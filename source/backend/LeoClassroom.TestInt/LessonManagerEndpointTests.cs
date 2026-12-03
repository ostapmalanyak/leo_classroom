using System.Net;
using System.Net.Http.Json;
using LeoClassroom.Endpoints;
using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Shared;
using LeoClassroom.TestInt.Util;

namespace LeoClassroom.TestInt;

public sealed class LessonManagerEndpointTests(WebApiTestFixture fixture) : WebApiTestBase(fixture)
{
    private const string OwnerIf = "IF000001";
    private const string OtherTeacherIf = "IF000002";
    private const string StudentIf = "IF000050";

    private long _courseId;
    private long _studentId;
    private long _otherStudentId;

    protected override async ValueTask ImportSeedDataAsync(DatabaseContext context)
    {
        var owner = new User
        {
            StudentId = OwnerIf,
            FirstName = "Olive",
            LastName = "Wren",
            Role = Role.Teacher
        };
        var student = new User
        {
            StudentId = StudentIf,
            FirstName = "Rae",
            LastName = "Hart",
            Class = "5AHIF",
            Role = Role.Student
        };
        var otherStudent = new User
        {
            StudentId = "IF000051",
            FirstName = "Sam",
            LastName = "Lane",
            Role = Role.Student
        };
        var roster = new Roster
        {
            Name = "5AHIF",
            Kind = RosterKind.Auto,
            ClassKey = "5AHIF",
            Members = [student]
        };

        context.Users.AddRange(owner, student, otherStudent);
        context.Rosters.Add(roster);
        await context.SaveChangesAsync(TestCancellationToken);

        var course = new Course
        {
            Title = "Algorithms",
            RosterId = roster.Id,
            OwnerId = owner.Id,
            Members = [student],
            StudentsRetainAccess = true,
            CreatedAt = TestClock.GetCurrentInstant()
        };
        context.Courses.Add(course);
        await context.SaveChangesAsync(TestCancellationToken);

        _courseId = course.Id;
        _studentId = student.Id;
        _otherStudentId = otherStudent.Id;
    }

    [Fact]
    public async Task TeacherCanCreateLessonRecordParticipationAndReadCourseTotals()
    {
        AuthenticateAsTeacher(OwnerIf);
        var date = Instant.FromUtc(2026, 12, 1, 10, 0);
        var create = new LessonCreateRequest("Binary search", date, "Worked through the examples.");

        var createResponse = await ApiClient.PostAsJsonAsync(
            $"api/courses/{_courseId}/lessons", create, JsonOptions, TestCancellationToken);

        createResponse.StatusCode.Should().Be(HttpStatusCode.Created);
        LessonManagerLessonDto lesson =
            await createResponse.Content.ReadFromJsonAsync<LessonManagerLessonDto>(JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The created lesson response was empty");
        lesson.Title.Should().Be("Binary search");
        lesson.Participants.Should().BeEmpty();

        var participation = new LessonParticipationRequest(2, 1, "Explained the solution clearly.");
        var participationResponse = await ApiClient.PutAsJsonAsync(
            $"api/courses/{_courseId}/lessons/{lesson.Id}/students/{_studentId}",
            participation,
            JsonOptions,
            TestCancellationToken);

        participationResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        LessonManagerParticipantDto updated =
            await participationResponse.Content.ReadFromJsonAsync<LessonManagerParticipantDto>(
                JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The participation response was empty");
        updated.StudentNumber.Should().Be(StudentIf);
        updated.ThumbsUpCount.Should().Be(2);
        updated.ThumbsDownCount.Should().Be(1);
        updated.Remark.Should().Be("Explained the solution clearly.");

        var invalidParticipationResponse = await ApiClient.PutAsJsonAsync(
            $"api/courses/{_courseId}/lessons/{lesson.Id}/students/{_studentId}",
            new LessonParticipationRequest(-1, 0, null),
            JsonOptions,
            TestCancellationToken);
        invalidParticipationResponse.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var outsideRosterResponse = await ApiClient.PutAsJsonAsync(
            $"api/courses/{_courseId}/lessons/{lesson.Id}/students/{_otherStudentId}",
            new LessonParticipationRequest(1, 0, null),
            JsonOptions,
            TestCancellationToken);
        outsideRosterResponse.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var secondLessonResponse = await ApiClient.PostAsJsonAsync(
            $"api/courses/{_courseId}/lessons",
            new LessonCreateRequest("Sorting", date.Plus(Duration.FromDays(1)), null),
            JsonOptions,
            TestCancellationToken);
        secondLessonResponse.StatusCode.Should().Be(HttpStatusCode.Created);
        LessonManagerLessonDto secondLesson =
            await secondLessonResponse.Content.ReadFromJsonAsync<LessonManagerLessonDto>(
                JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The second lesson response was empty");

        var secondParticipationResponse = await ApiClient.PutAsJsonAsync(
            $"api/courses/{_courseId}/lessons/{secondLesson.Id}/students/{_studentId}",
            new LessonParticipationRequest(3, 0, "Helped another group."),
            JsonOptions,
            TestCancellationToken);
        secondParticipationResponse.StatusCode.Should().Be(HttpStatusCode.OK);

        var totalsResponse = await ApiClient.GetAsync(
            $"api/courses/{_courseId}/lessons/participants", TestCancellationToken);

        totalsResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        LessonManagerParticipantDto[] totals =
            await totalsResponse.Content.ReadFromJsonAsync<LessonManagerParticipantDto[]>(
                JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The participant totals response was empty");
        totals.Should().ContainSingle();
        totals[0].ThumbsUpCount.Should().Be(5);
        totals[0].ThumbsDownCount.Should().Be(1);

        var lessonParticipantsResponse = await ApiClient.GetAsync(
            $"api/courses/{_courseId}/lessons/{lesson.Id}/participants", TestCancellationToken);

        lessonParticipantsResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        LessonManagerParticipantDto[] lessonParticipants =
            await lessonParticipantsResponse.Content.ReadFromJsonAsync<LessonManagerParticipantDto[]>(
                JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The lesson participants response was empty");
        lessonParticipants.Should().ContainSingle();
        lessonParticipants[0].Remark.Should().Be("Explained the solution clearly.");

        var update = new LessonUpdateRequest("Binary search", date, "Updated lesson notes.");
        var updateResponse = await ApiClient.PutAsJsonAsync(
            $"api/courses/{_courseId}/lessons/{lesson.Id}", update, JsonOptions, TestCancellationToken);

        updateResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        LessonManagerLessonDto updatedLesson =
            await updateResponse.Content.ReadFromJsonAsync<LessonManagerLessonDto>(
                JsonOptions, TestCancellationToken)
            ?? throw new InvalidOperationException("The updated lesson response was empty");
        updatedLesson.Notes.Should().Be("Updated lesson notes.");
    }

    [Fact]
    public async Task NonCourseTeacherCannotManageLessons()
    {
        AuthenticateAsTeacher(OtherTeacherIf);
        var create = new LessonCreateRequest("Binary search", Instant.FromUtc(2026, 12, 1, 10, 0), null);

        var response = await ApiClient.PostAsJsonAsync(
            $"api/courses/{_courseId}/lessons", create, JsonOptions, TestCancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }
}
