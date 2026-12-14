namespace LeoClassroom.Cli;

// An expected failure. The message is shown to the teacher as it is, without a stack trace.
public sealed class CliException(string message) : Exception(message);
