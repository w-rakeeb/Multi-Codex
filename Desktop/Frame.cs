using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using F = System.Windows.Forms;

partial class Relay
{
    // The standard non-client frame belongs to Windows. The WebView fills
    // the client rectangle only, so Snap, caption targets, window corners,
    // resizing and high-contrast borders use the user's system settings.
    const int CompactWidth = 376, CompactHeight = 278;
    const int StandardWidth = 1220, StandardHeight = 814;
    const int WmExitSizeMove = 0x232, WmDisplayChange = 0x7e;
    const int DwmDarkMode = 20, DwmCaptionColor = 35, DwmTextColor = 36;
    const int SystemDefault = -1;
    readonly DispatcherTimer rememberFrame = new() { Interval = TimeSpan.FromMilliseconds(380) };
    string FrameFile => Path.Combine(Data, "GUI", prefs.Mini ? "mini-window.json" : "window.json");
    sealed record Placement(string Display, double Width, double Height, double X, double Y, bool Maximized);
    Placement? saved;
    bool restoreMaximized, placing, placed, displayChanged;
    IntPtr frameHandle;

    [StructLayout(LayoutKind.Sequential)]
    struct NativeRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out NativeRect bounds);
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);

    // Match each WebView canvas before it paints its first frame.
    static readonly System.Collections.Generic.Dictionary<string, int> CanvasColors = new()
    {
        ["Paper"] = 0xF8F7F4,
        ["Presence"] = 0x0F1012,
    };

    static bool ValidCanvas(string? hex) => hex == "" || (hex != null &&
        System.Text.RegularExpressions.Regex.IsMatch(hex, @"\A#[0-9a-fA-F]{6}\z"));
    void SetFrameTheme()
    {
        if (prefs.Theme == null || !CanvasColors.TryGetValue(prefs.Theme, out var rgb)) { prefs.Theme = "Presence"; rgb = CanvasColors[prefs.Theme]; }
        if (!ValidCanvas(prefs.BackgroundHex)) prefs.BackgroundHex = "";
        if (prefs.BackgroundHex.Length == 7) rgb = Convert.ToInt32(prefs.BackgroundHex.Substring(1), 16);
        var color = System.Drawing.Color.FromArgb(rgb >> 16, rgb >> 8 & 255, rgb & 255);
        var brush = new SolidColorBrush(Color.FromRgb(color.R, color.G, color.B));
        brush.Freeze();
        Background = brush;
        view.DefaultBackgroundColor = color;
        if (frameHandle == IntPtr.Zero) return;

        var contrast = SystemParameters.HighContrast;
        var dark = !contrast && color.R*299 + color.G*587 + color.B*114 < 148000 ? 1 : 0;
        DwmSetWindowAttribute(frameHandle, DwmDarkMode, ref dark, sizeof(int));
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;
        var caption = contrast ? SystemDefault : System.Drawing.ColorTranslator.ToWin32(color);
        var text = contrast ? SystemDefault : dark == 1 ? 0xECECEC : 0x262626;
        DwmSetWindowAttribute(frameHandle, DwmCaptionColor, ref caption, sizeof(int));
        DwmSetWindowAttribute(frameHandle, DwmTextColor, ref text, sizeof(int));
    }
    int DefaultWidth => prefs.Mini ? 410 : StandardWidth;
    int DefaultHeight => prefs.Mini ? 510 : StandardHeight;
    int WidthFloor => prefs.Mini ? 318 : CompactWidth;
    int HeightFloor => prefs.Mini ? 224 : CompactHeight;
    void ChangeMode(bool mini)
    {
        if (prefs.Mini == mini) return;
        SaveFrame();
        prefs.Mini = mini;
        saved = null;
        try { if (File.Exists(FrameFile)) saved = JsonSerializer.Deserialize<Placement>(File.ReadAllText(FrameFile)); }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException) { }
        MinWidth = WidthFloor;
        MinHeight = HeightFloor;
        PlaceFrame(false);
        Save(prefs);
        OptionsChanged();
    }
    void ConfigureFrame()
    {
        Width = DefaultWidth;
        Height = DefaultHeight;
        MinWidth = WidthFloor;
        MinHeight = HeightFloor;
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        ResizeMode = ResizeMode.CanResize;
        WindowStartupLocation = WindowStartupLocation.Manual;
        WindowStyle = WindowStyle.SingleBorderWindow;
        Content = view;
        SetFrameTheme();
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
        rememberFrame.Tick += (_, _) => SaveFrame();
        SourceInitialized += (_, _) =>
        {
            if (WindowState != WindowState.Minimized) PlaceFrame(false);
        };
        LocationChanged += (_, _) => RememberSoon();
        SizeChanged += (_, _) => RememberSoon();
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
    double Scale() => Math.Max(96, GetDpiForWindow(frameHandle)) / 96d;

    IntPtr FrameMessage(IntPtr h, int message, IntPtr wp, IntPtr lp, ref bool handled)
    {
        if (message == WmTimeChange || message == WmSettingChange) RefreshWindowsClock();
        if (message == WmSettingChange) SetFrameTheme();
        if (message == WmExitSizeMove) SaveFrame();
        if (message == WmDisplayChange)
        {
            displayChanged = true;
            Dispatcher.BeginInvoke(DispatcherPriority.Background, new Action(RefitAfterDisplayChange));
        }
        return IntPtr.Zero;
    }

    // Windows also notifies minimized and hidden tray windows. Defer any
    // repositioning until the window can use its new monitor's work area.
    void RefitAfterDisplayChange()
    {
        if (!displayChanged || !IsLoaded || !IsVisible || WindowState == WindowState.Minimized) return;
        displayChanged = false;
        if (placed && WindowState == WindowState.Normal) PlaceFrame(false);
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
        else saved = (saved ?? new Placement(screen.DeviceName, DefaultWidth, DefaultHeight, .5, .5, true)) with { Display = screen.DeviceName, Maximized = restoreMaximized };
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
                int w = Fit(layout?.Width ?? DefaultWidth, WidthFloor, area.Width),
                    h = Fit(layout?.Height ?? DefaultHeight, HeightFloor, area.Height);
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
        }
        finally { placing = false; }
        RememberSoon();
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
