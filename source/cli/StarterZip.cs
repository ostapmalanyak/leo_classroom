using System.ComponentModel;
using System.Diagnostics;
using System.IO.Compression;
using System.Text;

namespace LeoClassroom.Cli;

// Turns a folder into the ZIP the server makes a starter repository from.
public static class StarterZip
{
    // the server's own limits, checked here so a wrong folder fails before the upload instead of after it
    public const long MaxUploadBytes = 50L * 1024 * 1024;
    private const int MaxFiles = 5000;

    // The files students would get, relative to the folder. In a git folder that is what git would commit, so
    // everything in .gitignore stays out.
    public static (IReadOnlyList<string> Files, bool UsedGit) Collect(string folder)
    {
        bool usedGit = IsInsideGitFolder(folder);
        IEnumerable<string> candidates = usedGit ? ListWithGit(folder) : ListAll(folder);
        string[] files =
        [
            .. candidates.Where(file => !file.Split('/').Contains(".git", StringComparer.OrdinalIgnoreCase))
                         .Where(file => IsStarterFile(Path.GetFullPath(Path.Combine(folder, file))))
                         .Take(MaxFiles + 1)
                         .Order(StringComparer.Ordinal)
        ];
        if (files.Length == 0)
        {
            throw new CliException($"There are no files in {folder}.");
        }
        if (files.Length > MaxFiles)
        {
            throw new CliException($"There are more than {MaxFiles} files in {folder}. Is this the right folder?");
        }

        return (files, usedGit);
    }

    public static void Write(string folder, IReadOnlyList<string> files, Stream destination)
    {
        using var archive = new ZipArchive(destination, ZipArchiveMode.Create, leaveOpen: true);
        foreach (string file in files)
        {
            // The server drops a single top folder. Adding one here keeps it from dropping the teacher's own, for
            // example when the folder only contains src/.
            archive.CreateEntryFromFile(Path.Combine(folder, file), $"starter/{file}");
        }
    }

    // Links could point outside the folder, and the server refuses them; leoclassroom itself may lie next to the files.
    private static bool IsStarterFile(string path) =>
        File.Exists(path) && new FileInfo(path).LinkTarget is null && path != Environment.ProcessPath;

    private static bool IsInsideGitFolder(string folder)
    {
        for (DirectoryInfo? current = new(Path.GetFullPath(folder)); current is not null; current = current.Parent)
        {
            if (Path.Exists(Path.Combine(current.FullName, ".git")))
            {
                return true;
            }
        }

        return false;
    }

    private static IEnumerable<string> ListAll(string folder) =>
        Directory.EnumerateFiles(folder, "*", new EnumerationOptions
        {
            RecurseSubdirectories = true,
            AttributesToSkip = FileAttributes.ReparsePoint,
            IgnoreInaccessible = false
        }).Select(path => Path.GetRelativePath(folder, path).Replace('\\', '/'));

    // Never falls back to every file when git fails: that would hand out what .gitignore keeps private.
    private static string[] ListWithGit(string folder)
    {
        var start = new ProcessStartInfo("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        {
            WorkingDirectory = folder,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8
        };

        try
        {
            using Process git = Process.Start(start) ?? throw new CliException("Could not start git.");
            Task<string> errors = git.StandardError.ReadToEndAsync();
            string output = git.StandardOutput.ReadToEnd();
            git.WaitForExit();

            return git.ExitCode == 0
                ? output.Split('\0', StringSplitOptions.RemoveEmptyEntries)
                : throw new CliException($"git could not list the files of this folder: {errors.Result.Trim()}");
        }
        catch (Win32Exception)
        {
            throw new CliException("This folder belongs to git, but git is not installed. "
                                   + "Install git, or hand out a ZIP with --zip.");
        }
    }
}
