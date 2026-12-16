using System.Runtime.InteropServices;

namespace LeoClassroom.Cli;

// Started from Explorer, Windows gives leoclassroom a console window of its own and closes it the moment leoclassroom
// ends, so the help would flash by unread. A console that no other process (no shell) is attached to tells
// that case apart from a terminal, which then is kept open until a key is pressed.
public static class DoubleClick
{
    public static bool Detected()
    {
        if (!OperatingSystem.IsWindows() || Console.IsInputRedirected)
        {
            return false;
        }

        try
        {
            return GetConsoleProcessList(new uint[2], 2) == 1;
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
            return false;
        }
    }

    public static void WaitForKey()
    {
        Ui.Line();
        Ui.Note("leoclassroom is used from a terminal: open PowerShell and type leoclassroom help.");
        Ui.Note("Press any key to close this window.");
        Console.ReadKey(intercept: true);
    }

    [DllImport("kernel32.dll")]
    private static extern uint GetConsoleProcessList([Out] uint[] processList, uint processCount);
}
