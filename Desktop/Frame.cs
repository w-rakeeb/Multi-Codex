using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using F = System.Windows.Forms;

partial class Relay
{
    // A WebView2 child HWND can consume WM_NCHITTEST before WindowChrome sees
    // it. Keep the outer strip owned by WPF on all four sides, at every DPI.
    const int BorderDip = 8;
    const int CompactWidth = 376, CompactHeight = 278;
    const int StandardWidth = 1220, StandardHeight = 814;
    const int WmNcHitTest = 0x84, WmExitSizeMove = 0x232, WmDisplayChange = 0x7e;
    readonly DispatcherTimer rememberFrame = new() { Interval = TimeSpan.FromMilliseconds(380) };
    static string FrameFile => Path.Combine(Data, "GUI", "window.json");
    sealed record Placement(string Display, double Width, double Height, double X, double Y, bool Maximized);
    Placement? saved;
    bool restoreMaximized, placing, placed, displayChanged;
    IntPtr frameHandle;

    // The outline sits on the existing native resize strip and never takes
    // pointer input. The WebView fills the work area when maximized.
    readonly Border perimeter = new()
    {
        IsHitTestVisible = false,
        Focusable = false,
        SnapsToDevicePixels = true,
        BorderThickness = new Thickness(1)
    };
    string frameColor = "";

    void UpdateOutline()
    {
        var hex = prefs.Theme switch
        {
            "Midnight" => IsActive ? "#7D8AA1" : "#626C7F",
            "Paper" => IsActive ? "#89847D" : "#A19C95",
            "Forest" => IsActive ? "#779788" : "#5F796D",
            _ => IsActive ? "#918A7E" : "#746E65"
        };
        if (SystemParameters.HighContrast)
        {
            var c = SystemColors.WindowTextColor;
            hex = $"#{c.R:X2}{c.G:X2}{c.B:X2}";
        }
        if (hex == frameColor) return;
        frameColor = hex;
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        perimeter.BorderBrush = brush;
        PostFrame();
    }

    [StructLayout(LayoutKind.Sequential)]
    struct NativeRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out NativeRect bounds);
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);

    void SetFrameTheme()
    {
        var color = prefs.Theme switch
        {
            "Midnight" => System.Drawing.Color.FromArgb(17, 18, 21),
            "Paper" => System.Drawing.Color.FromArgb(248, 247, 244),
            "Forest" => System.Drawing.Color.FromArgb(18, 25, 22),
            _ => System.Drawing.Color.FromArgb(31, 30, 28)
        };
        var brush = new SolidColorBrush(Color.FromRgb(color.R, color.G, color.B));
        brush.Freeze();
        Background = brush;
        UpdateOutline();
        view.DefaultBackgroundColor = color;
        if (frameHandle != IntPtr.Zero)
        {
            int dark = prefs.Theme == "Paper" ? 0 : 1;
            DwmSetWindowAttribute(frameHandle, 20, ref dark, 4);
        }
    }

    void ConfigureFrame()
    {
        Width = StandardWidth;
        Height = StandardHeight;
        MinWidth = CompactWidth;
        MinHeight = CompactHeight;
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        ResizeMode = ResizeMode.CanResize;
        WindowStartupLocation = WindowStartupLocation.Manual;
        var surface = new Grid();
        surface.Children.Add(view);
        surface.Children.Add(perimeter);
        Content = surface;
        Activated += (_, _) => UpdateOutline();
        Deactivated += (_, _) => UpdateOutline();
        SetFrameTheme();
        view.Margin = new Thickness(BorderDip);
        try
        {
            if (File.Exists(FrameFile)) saved = JsonSerializer.Deserialize<Placement>(File.ReadAllText(FrameFile));
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException) { }
        restoreMaximized = saved?.Maximized == true;
        SourceInitialized += (_, _) =>
        {
            frameHandle = new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(frameHandle)?.AddHook(FrameMessage);
            SetFrameTheme();
        };
        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 0,
            GlassFrameThickness = new Thickness(0),
            ResizeBorderThickness = new Thickness(BorderDip),
            CornerRadius = new CornerRadius(0),
            UseAeroCaptionButtons = false
        });
        rememberFrame.Tick += (_, _) => SaveFrame();
        SourceInitialized += (_, _) =>
        {
            if (WindowState != WindowState.Minimized) PlaceFrame(false);
        };
        LocationChanged += (_, _) => RememberSoon();
        SizeChanged += (_, _) => { if (WindowState == WindowState.Maximized) UpdateInsets(); RememberSoon(); };
        DpiChanged += (_, _) => Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(UpdateInsets));
        StateChanged += (_, _) =>
        {
            if (WindowState != WindowState.Minimized)
            {
                // A sign-in launch can stay minimized until the user clicks
                // the Windows taskbar. That path never calls Restore().
                if (!placed && !placing)
                {
                    Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(() =>
                    {
                        if (!placed && IsVisible && WindowState != WindowState.Minimized)
                            PlaceFrame(false);
                    }));
                    return;
                }
                if (displayChanged)
                    Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(RefitAfterDisplayChange));
                restoreMaximized = WindowState == WindowState.Maximized;
                UpdateInsets();
                Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(UpdateInsets));
                PostFrame();
                RememberSoon();
            }
        };
        IsVisibleChanged += (_, _) =>
        {
            if (IsVisible && displayChanged)
                Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(RefitAfterDisplayChange));
        };
        Closing += (_, _) => SaveFrame();
        Closed += (_, _) => rememberFrame.Stop();
    }
    // Windows can grow a maximized HWND past the monitor on each side.
    // Keep the embedded client and its title bar within the usable desktop.
    void UpdateInsets()
    {
        if (WindowState == WindowState.Minimized) return;
        perimeter.Visibility = WindowState == WindowState.Maximized ? Visibility.Collapsed : Visibility.Visible;
        var inset = new Thickness(BorderDip);
        if (WindowState == WindowState.Maximized && frameHandle != IntPtr.Zero && GetWindowRect(frameHandle, out var r))
        {
            var area = F.Screen.FromHandle(frameHandle).WorkingArea;
            var scale = Scale();
            double Visible(int overlap) => Math.Clamp(overlap / scale, 0, 64);
            inset = new Thickness(Visible(area.Left - r.Left), Visible(area.Top - r.Top), Visible(r.Right - area.Right), Visible(r.Bottom - area.Bottom));
        }
        if (view.Margin != inset) view.Margin = inset;
    }

    void PostFrame() => Post(new { type = "frame", maximized = restoreMaximized, frameColor });
    double Scale() => Math.Max(96, GetDpiForWindow(frameHandle)) / 96d;

    IntPtr FrameMessage(IntPtr h, int message, IntPtr wp, IntPtr lp, ref bool handled)
    {
        if (message == WmTimeChange || message == WmSettingChange) RefreshWindowsClock();
        if (message == WmSettingChange) UpdateOutline();
        if (message == WmExitSizeMove) SaveFrame();
        if (message == WmDisplayChange)
        {
            displayChanged = true;
            Dispatcher.BeginInvoke(DispatcherPriority.Background, new Action(RefitAfterDisplayChange));
        }
        if (message != WmNcHitTest || IsZoomed(h) || IsIconic(h) || !GetWindowRect(h, out var b)) return IntPtr.Zero;
        // Signed coordinates support monitors to the left of or above the primary.
        int x = unchecked((short)lp.ToInt64()) - b.Left, y = unchecked((short)(lp.ToInt64() >> 16)) - b.Top;
        int right = b.Right - b.Left - 1 - x, bottom = b.Bottom - b.Top - 1 - y;
        if (Math.Min(Math.Min(x, right), Math.Min(y, bottom)) < 0) return IntPtr.Zero;
        double factor = Scale();
        int band = (int)Math.Ceiling(BorderDip * factor), corner = (int)Math.Round(18 * factor);
        if (x >= band && right >= band && y >= band && bottom >= band) return IntPtr.Zero;
        handled = true;
        if (y < corner) return (IntPtr)(x < corner ? 13 : right < corner ? 14 : 12);
        if (bottom < corner) return (IntPtr)(x < corner ? 16 : right < corner ? 17 : 15);
        return (IntPtr)(x < band ? 10 : 11);
    }

    // Windows also notifies minimized and hidden tray windows. Defer any
    // repositioning until the window can use its new monitor's work area.
    void RefitAfterDisplayChange()
    {
        if (!displayChanged || !IsLoaded || !IsVisible || WindowState == WindowState.Minimized) return;
        displayChanged = false;
        if (WindowState == WindowState.Maximized) UpdateInsets();
        else if (placed) PlaceFrame(false);
    }

    void RememberSoon()
    {
        if (!placed || placing || !IsLoaded || WindowState == WindowState.Minimized) return;
        rememberFrame.Stop();
        rememberFrame.Start();
    }
    void SaveFrame()
    {
        rememberFrame.Stop();
        if (displayChanged || !placed || placing || frameHandle == IntPtr.Zero || !IsLoaded || WindowState == WindowState.Minimized) return;
        var screen = F.Screen.FromHandle(frameHandle);
        if (WindowState == WindowState.Normal && GetWindowRect(frameHandle, out var b) && !IsZoomed(frameHandle) && !IsIconic(frameHandle))
        {
            int w = b.Right - b.Left, h = b.Bottom - b.Top;
            if (w < 1 || h < 1) return;
            var area = screen.WorkingArea;
            double Ratio(int offset, int space) => space <= 0 ? .5 : Math.Clamp((double)offset / space, 0, 1);
            saved = new Placement(screen.DeviceName, w / Scale(), h / Scale(), Ratio(b.Left - area.Left, area.Width - w), Ratio(b.Top - area.Top, area.Height - h), false);
        }
        else saved = (saved ?? new Placement(screen.DeviceName, StandardWidth, StandardHeight, .5, .5, true)) with { Display = screen.DeviceName, Maximized = restoreMaximized };
        try
        {
            var json = JsonSerializer.Serialize(saved);
            File.WriteAllText(FrameFile + ".tmp", json);
            File.Move(FrameFile + ".tmp", FrameFile, true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) {/* Layout is optional on read-only media. */}
    }
    void PlaceFrame(bool reset)
    {
        if (frameHandle == IntPtr.Zero || placing) return;
        placing = true;
        try
        {
            var layout = reset ? null : saved;
            var screen = reset ? F.Screen.FromHandle(frameHandle) :
                F.Screen.AllScreens.FirstOrDefault(s => s.DeviceName == layout?.Display) ?? F.Screen.FromPoint(F.Cursor.Position);
            var area = screen.WorkingArea;
            if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;
            const uint flags = 0x14; // Keep focus and Z-order.
            void Apply()
            {
                var scale = Scale();
                int Fit(double dip, int min, int available) => (int)Math.Clamp(Math.Round(Math.Clamp(dip, min, 16384) * scale), Math.Min(min * scale, available), available);
                int w = Fit(layout?.Width ?? StandardWidth, CompactWidth, area.Width),
                    h = Fit(layout?.Height ?? StandardHeight, CompactHeight, area.Height);
                int x = area.Left + (int)Math.Round((area.Width - w) * Math.Clamp(layout?.X ?? .5, 0, 1));
                int y = area.Top + (int)Math.Round((area.Height - h) * Math.Clamp(layout?.Y ?? .5, 0, 1));
                SetWindowPos(frameHandle, IntPtr.Zero, x, y, w, h, flags);
            }
            var dpi = Scale();
            Apply();
            if (Math.Abs(Scale() - dpi) > .01) Apply();
            if (layout?.Maximized == true) WindowState = WindowState.Maximized;
            restoreMaximized = WindowState == WindowState.Maximized;
            placed = true;
            displayChanged = false;
            UpdateInsets();
            PostFrame();
        }
        finally { placing = false; }
        RememberSoon();
    }
    void ToggleMaximized()
    {
        if (WindowState == WindowState.Normal) SaveFrame();
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    }
    void Restore()
    {
        var maximize = restoreMaximized;
        Show();
        if (!placed) PlaceFrame(false);
        else if (WindowState == WindowState.Minimized) WindowState = maximize ? WindowState.Maximized : WindowState.Normal;
        Activate();
    }
}
