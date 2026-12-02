using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Util;

namespace LeoClassroom.Test;

public sealed class ForgejoRepoUrlTests
{
    private static readonly ForgejoSettings Settings = new()
    {
        BaseUrl = "http://forgejo:3000",
        PublicBaseUrl = "https://git.school.at",
        AdminToken = "t",
        WebhookSecret = "s",
        WebhookTargetUrl = "http://api/hook"
    };

    [Theory]
    [InlineData("http://forgejo:3000/course-7/starter.git")]
    [InlineData("https://git.school.at/course-7/starter")]
    [InlineData("https://GIT.school.at/course-7/starter/")]
    public void TryParseLocal_EitherBaseUrl_ReadsOwnerAndName(string url)
    {
        LocalRepo? repo = ForgejoRepoUrl.TryParseLocal(url, Settings);

        repo.Should().Be(new LocalRepo("course-7", "starter"));
    }

    [Theory]
    [InlineData("https://github.com/course-7/starter")]
    [InlineData("https://git.school.at/course-7/starter/src/branch/main")]
    [InlineData("https://git.school.at/course-7")]
    [InlineData("not a url")]
    [InlineData(null)]
    public void TryParseLocal_AnythingElse_IsNotOurs(string? url)
    {
        ForgejoRepoUrl.TryParseLocal(url, Settings).Should().BeNull();
    }

    [Fact]
    public void TryParseLocal_BaseUrlWithPath_ReadsBelowIt()
    {
        ForgejoSettings settings = new()
        {
            BaseUrl = "https://school.at/git/",
            AdminToken = "t",
            WebhookSecret = "s",
            WebhookTargetUrl = "http://api/hook"
        };

        ForgejoRepoUrl.TryParseLocal("https://school.at/git/IF123/demo", settings)
                      .Should().Be(new LocalRepo("IF123", "demo"));
        ForgejoRepoUrl.TryParseLocal("https://school.at/other/IF123", settings).Should().BeNull();
    }

    [Fact]
    public void Normalized_LowerCasesBothParts()
    {
        new LocalRepo("IF123", "Demo").Normalized().Should().Be(new LocalRepo("if123", "demo"));
    }
}
