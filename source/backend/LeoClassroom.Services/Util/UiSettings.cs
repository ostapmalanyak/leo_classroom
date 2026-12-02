namespace LeoClassroom.Services.Util;

/// <summary>
///     Who may see the app as if nothing had ever been dismissed or set up
/// </summary>
/// <remarks>
///     <para>
///         Some steps disappear once they are done - the git login block after the first successful clone,
///         the git notice after a student closed it. That is right for everyone who is not debugging them,
///         and wrong for the person who has to look at them again and again.
///     </para>
///     <para>
///         Named by student id rather than by role on purpose: this is one account looking at the app, not a
///         privilege the staff as a whole should have. Keeping it in configuration means it changes with a
///         restart instead of a migration.
///     </para>
/// </remarks>
public sealed class UiSettings
{
    public const string SectionKey = "Ui";

    /// <summary>Student ids that always see the steps the app normally hides once they are done</summary>
    public string[] AlwaysShow { get; set; } = [];
}
