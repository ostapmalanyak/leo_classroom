using System.Net;
using System.Net.Http.Json;
using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Shared;
using LeoClassroom.TestInt.Util;
using Microsoft.EntityFrameworkCore;

namespace LeoClassroom.TestInt;

public sealed class StarterRepoEndpointTests(WebApiTestFixture fixture) : WebApiTestBase(fixture)
{
    private const string OwnerIf = "IF000001";
    private const string CoTeacherIf = "IF000002";
    private const string OutsiderIf = "IF000003";
    private const string StudentIf = "IF000050";
    private const string Starter = "algorithms-1/starter";

    protected override async ValueTask ImportSeedDataAsync(DatabaseContext context)
    {
        var roster = new Roster { Name = "5AHIF", Kind = RosterKind.Auto, ClassKey = "5AHIF" };
        var owner = new User { StudentId = OwnerIf, FirstName = "Olive", LastName = "Wren", Role = Role.Teacher };
        var coTeacher = new User { StudentId = CoTeacherIf, FirstName = "Carl", LastName = "Tan", Role = Role.Teacher };
        var outsider = new User { StudentId = OutsiderIf, FirstName = "Otto", LastName = "Berg", Role = Role.Teacher };
        context.Rosters.Add(roster);
        context.Users.AddRange(owner, coTeacher, outsider);
        await context.SaveChangesAsync(TestContext.Current.CancellationToken);

        var course = new Course
        {
            Title = "Algorithms", RosterId = roster.Id, OwnerId = owner.Id, ForgejoOrg = "algorithms-1",
            CreatedAt = TestClock.GetCurrentInstant(), CoTeachers = [coTeacher]
        };
        context.Courses.Add(course);
        await context.SaveChangesAsync(TestContext.Current.CancellationToken);

        context.Assignments.Add(new Assignment
        {
            CourseId = course.Id, Title = "Sorting", Slug = "sorting", OwnerId = owner.Id,
            DeadlineKind = DeadlineKind.None, StarterSourceKind = StarterSourceKind.CopyRepo,
            StarterRepoUrl = $"http://forgejo.test/{Starter}", DownloadSnapshotMode = DownloadSnapshotMode.Deadline
        });
        await context.SaveChangesAsync(TestContext.Current.CancellationToken);
    }

    private async Task<OwnedRepository[]> ListAsync() =>
        (await ApiClient.GetFromJsonAsync<OwnedRepository[]>("api/my-repos", JsonOptions, TestCancellationToken))!;

    [Fact]
    public async Task List_CourseOwner_SeesOwnReposAndTheCourseStarter()
    {
        AuthenticateAsTeacher(OwnerIf);

        OwnedRepository[] repos = await ListAsync();

        repos.Select(r => r.FullName).Should().Equal(Starter, $"{OwnerIf}/notes");
        OwnedRepository starter = repos[0];
        starter.IsOwnedByMe.Should().BeFalse();
        starter.Starter.Should().NotBeNull();
        starter.Starter?.Assignments.Should().ContainSingle(a => a.Title == "Sorting");
        starter.Starter?.DeleteOn.Should().BeGreaterThan(TestClock.GetCurrentInstant());
        repos[1].IsOwnedByMe.Should().BeTrue();
        repos[1].Starter.Should().BeNull();
    }

    [Fact]
    public async Task List_CoTeacherOfTheCourse_SeesTheStarter()
    {
        AuthenticateAsTeacher(CoTeacherIf);

        OwnedRepository[] repos = await ListAsync();

        repos.Should().Contain(r => r.FullName == Starter && r.Starter != null);
    }

    [Fact]
    public async Task List_UnrelatedTeacher_DoesNotSeeTheStarter()
    {
        AuthenticateAsTeacher(OutsiderIf);

        OwnedRepository[] repos = await ListAsync();

        repos.Select(r => r.FullName).Should().Equal($"{OutsiderIf}/notes");
    }

    [Fact]
    public async Task List_Student_Returns403()
    {
        AuthenticateAsStudent(StudentIf);

        var response = await ApiClient.GetAsync("api/my-repos", TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Extend_CoTeacher_PersistsALaterDeletionDate()
    {
        AuthenticateAsTeacher(CoTeacherIf);
        Instant before = (await ListAsync()).Single(r => r.FullName == Starter).Starter?.DeleteOn
                         ?? throw new InvalidOperationException("starter has no clock");

        var response = await ApiClient.PostAsync($"api/my-repos/{Starter}/extend", null, TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        StarterRetentionExtended extended =
            (await response.Content.ReadFromJsonAsync<StarterRetentionExtended>(JsonOptions, TestCancellationToken))!;
        extended.DeleteOn.Should().BeGreaterThan(before);
        StarterRetention? after = (await ListAsync()).Single(r => r.FullName == Starter).Starter;
        after?.DeleteOn.Should().Be(extended.DeleteOn);
        after?.IsExtended.Should().BeTrue();
        await ModifyDatabaseContentAsync(async context =>
        {
            StarterRepoRetention row = await context.StarterRepoRetentions.SingleAsync(TestCancellationToken);
            row.Owner.Should().Be("algorithms-1");
            row.ExtendedUntil.Should().Be(extended.DeleteOn);
        });
    }

    [Fact]
    public async Task Extend_UnrelatedTeacher_Returns404AndChangesNothing()
    {
        AuthenticateAsTeacher(OutsiderIf);

        var response = await ApiClient.PostAsync($"api/my-repos/{Starter}/extend", null, TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        await ModifyDatabaseContentAsync(async context =>
            (await context.StarterRepoRetentions.CountAsync(TestCancellationToken)).Should().Be(0));
    }

    [Fact]
    public async Task Delete_CourseOwner_DeletesTheStarter()
    {
        AuthenticateAsTeacher(OwnerIf);

        var response = await ApiClient.DeleteAsync($"api/my-repos/{Starter}", TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Delete_OwnRepository_Returns204()
    {
        AuthenticateAsTeacher(OutsiderIf);

        var response = await ApiClient.DeleteAsync($"api/my-repos/{OutsiderIf}/notes", TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Delete_UnrelatedTeacher_Returns404()
    {
        AuthenticateAsTeacher(OutsiderIf);

        var response = await ApiClient.DeleteAsync($"api/my-repos/{Starter}", TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }
}
