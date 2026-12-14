using System.Runtime.InteropServices;
using System.Text;

namespace LeoClassroom.Cli;

// What the terminal can show. Colors and symbols only go to a terminal: a pipe or a file gets plain text, so a
// script that reads leoclassroom's output never sees an escape code. NO_COLOR (no-color.org) turns colors off too.
public static class Terminal
{
    private const int StdOutput = -11;
    private const int StdError = -12;
    private const uint VirtualTerminalProcessing = 0x0004;

    private static Encoding? originalEncoding;

    public static bool OutColor { get; private set; }

    public static bool ErrColor { get; private set; }

    // Symbols like ✓ need UTF-8. Linux and macOS terminals are, a Windows console only once it is told so.
    public static bool Unicode => Console.OutputEncoding.CodePage == Encoding.UTF8.CodePage;

    public static void Setup()
    {
        bool wanted = Environment.GetEnvironmentVariable("NO_COLOR") is not { Length: > 0 }
                      && Environment.GetEnvironmentVariable("TERM") != "dumb";
        OutColor = wanted && !Console.IsOutputRedirected && AllowEscapes(StdOutput);
        ErrColor = wanted && !Console.IsErrorRedirected && AllowEscapes(StdError);

        // only for a console: redirected output keeps the encoding a script expects
        if (OperatingSystem.IsWindows() && !Console.IsOutputRedirected && !Unicode)
        {
            originalEncoding = Console.OutputEncoding;
            Console.OutputEncoding = new UTF8Encoding(false);
        }
    }

    // A Windows console keeps its code page after leoclassroom ends, so the one it had is put back.
    public static void Restore()
    {
        if (originalEncoding is not null)
        {
            Console.OutputEncoding = originalEncoding;
        }
    }

    // Windows consoles show escape codes as text until this is switched on; every other terminal understands them.
    private static bool AllowEscapes(int stream)
    {
        if (!OperatingSystem.IsWindows())
        {
            return true;
        }

        try
        {
            nint handle = GetStdHandle(stream);

            return GetConsoleMode(handle, out uint mode)
                   && ((mode & VirtualTerminalProcessing) != 0
                       || SetConsoleMode(handle, mode | VirtualTerminalProcessing));
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
            return false;
        }
    }

    [DllImport("kernel32.dll")]
    private static extern nint GetStdHandle(int stream);

    [DllImport("kernel32.dll")]
    private static extern bool GetConsoleMode(nint handle, out uint mode);

    [DllImport("kernel32.dll")]
    private static extern bool SetConsoleMode(nint handle, uint mode);
}
