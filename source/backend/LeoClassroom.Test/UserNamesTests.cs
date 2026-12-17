using LeoClassroom.Services;

namespace LeoClassroom.Test;

public sealed class UserNamesTests
{
    [Theory]
    [InlineData(null, null)]
    [InlineData("", "")]
    [InlineData("  ", " ")]
    public void OrUsername_NoName_UsesUsernameAsFirstName(string? firstName, string? lastName)
    {
        UserNames.OrUsername("mmuster", firstName, lastName).Should().Be(("mmuster", string.Empty));
    }

    [Theory]
    [InlineData("Max", "Muster", "Max", "Muster")]
    [InlineData("Max", null, "Max", "")]
    [InlineData(null, "Muster", "", "Muster")]
    public void OrUsername_AnyName_KeepsTheName(string? firstName, string? lastName, string expectedFirst,
                                                string expectedLast)
    {
        UserNames.OrUsername("mmuster", firstName, lastName).Should().Be((expectedFirst, expectedLast));
    }
}
