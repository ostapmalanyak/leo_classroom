using FluentValidation;
using LeoClassroom.Auth;
using LeoClassroom.Services;
using LeoClassroom.Shared;
using LeoClassroom.Util;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using ServiceNotFound = OneOf.Types.NotFound;

namespace LeoClassroom.Endpoints;

public static class LessonManagerEndpoints
{
    extension(IEndpointRouteBuilder app)
    {
        public void MapLessonManagerEndpoints()
        {
            var lessons = app.MapGroup("/api/courses/{courseId:long:min(1)}/lessons")
                             .WithTags("Lesson manager")
                             .RequireAuthorization(AuthPolicies.RequireTeacher);

            lessons.MapGet("/", GetLessonsAsync);
            lessons.MapGet("/{lessonId:long:min(1)}", GetLessonAsync);
            lessons.MapGet("/participants", GetParticipantTotalsAsync);
            lessons.MapGet("/{lessonId:long:min(1)}/participants", GetLessonParticipantsAsync);
            lessons.MapPost("/", AddLessonAsync);
            lessons.MapPut("/{lessonId:long:min(1)}", UpdateLessonAsync);
            lessons.MapPut("/{lessonId:long:min(1)}/students/{studentId:long:min(1)}", SetParticipationAsync);
        }
    }

    private static async ValueTask<Results<Ok<LessonManagerLessonDto>, NotFound, ProblemHttpResult>> GetLessonAsync(
        [FromRoute] long courseId,
        [FromRoute] long lessonId,
        [FromServices] ILessonManagerService service)
    {
        var result = await service.GetLessonAsync(courseId, lessonId);

        return result.Match<Results<Ok<LessonManagerLessonDto>, NotFound, ProblemHttpResult>>(
            lesson => TypedResults.Ok(LessonManagerLessonDto.From(lesson)),
            notFound => TypedResults.NotFound(),
            forbidden => ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Ok<IReadOnlyCollection<LessonManagerLessonDto>>, NotFound, ProblemHttpResult>>
        GetLessonsAsync([FromRoute] long courseId, [FromServices] ILessonManagerService service)
    {
        var result = await service.GetLessonsAsync(courseId);

        return result.Match<Results<Ok<IReadOnlyCollection<LessonManagerLessonDto>>, NotFound, ProblemHttpResult>>(
            lessons => TypedResults.Ok<IReadOnlyCollection<LessonManagerLessonDto>>(
                lessons.Select(LessonManagerLessonDto.From).ToArray()),
            notFound => TypedResults.NotFound(),
            forbidden => ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Ok<IReadOnlyCollection<LessonManagerParticipantDto>>, NotFound,
        ProblemHttpResult>> GetParticipantTotalsAsync(
        [FromRoute] long courseId, [FromServices] ILessonManagerService service)
    {
        var result = await service.GetParticipantTotalsAsync(courseId);

        return result.Match<Results<Ok<IReadOnlyCollection<LessonManagerParticipantDto>>, NotFound,
            ProblemHttpResult>>(
            participants => TypedResults.Ok<IReadOnlyCollection<LessonManagerParticipantDto>>(
                participants.Select(LessonManagerParticipantDto.From).ToArray()),
            notFound => TypedResults.NotFound(),
            forbidden => ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Ok<IReadOnlyCollection<LessonManagerParticipantDto>>, NotFound,
        ProblemHttpResult>> GetLessonParticipantsAsync(
        [FromRoute] long courseId, [FromRoute] long lessonId, [FromServices] ILessonManagerService service)
    {
        var result = await service.GetLessonParticipantsAsync(courseId, lessonId);

        return result.Match<Results<Ok<IReadOnlyCollection<LessonManagerParticipantDto>>, NotFound,
            ProblemHttpResult>>(
            participants => TypedResults.Ok<IReadOnlyCollection<LessonManagerParticipantDto>>(
                participants.Select(LessonManagerParticipantDto.From).ToArray()),
            notFound => TypedResults.NotFound(),
            forbidden => ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound,
        ProblemHttpResult>> AddLessonAsync(
        [FromRoute] long courseId,
        [FromBody] LessonCreateRequest request,
        [FromServices] ILessonManagerService service,
        [FromServices] LeoClassroom.Persistence.Util.ITransactionProvider transaction)
    {
        if (new LessonCreateRequest.Validator().Check(request) is { } validationProblem)
        {
            return validationProblem;
        }

        await transaction.BeginTransactionAsync();
        var result = await service.AddLessonAsync(courseId, request.Title, request.HeldAt, request.Notes);

        return await result.Match(OnCreatedAsync, OnNotFoundAsync, OnForbiddenAsync);

        async ValueTask<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnCreatedAsync(LessonManagerLesson lesson)
        {
            await transaction.CommitAsync();

            return TypedResults.Created(
                $"/api/courses/{courseId}/lessons/{lesson.Id}",
                LessonManagerLessonDto.From(lesson));
        }

        static ValueTask<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnNotFoundAsync(ServiceNotFound notFound) =>
            ValueTask.FromResult<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(TypedResults.NotFound());

        static ValueTask<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnForbiddenAsync(Forbidden forbidden) =>
            ValueTask.FromResult<Results<Created<LessonManagerLessonDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound,
        ProblemHttpResult>> UpdateLessonAsync(
        [FromRoute] long courseId,
        [FromRoute] long lessonId,
        [FromBody] LessonUpdateRequest request,
        [FromServices] ILessonManagerService service,
        [FromServices] LeoClassroom.Persistence.Util.ITransactionProvider transaction)
    {
        if (new LessonUpdateRequest.Validator().Check(request) is { } validationProblem)
        {
            return validationProblem;
        }

        await transaction.BeginTransactionAsync();
        var result = await service.UpdateLessonAsync(
            courseId, lessonId, request.Title, request.HeldAt, request.Notes);

        return await result.Match(OnUpdatedAsync, OnNotFoundAsync, OnForbiddenAsync);

        async ValueTask<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnUpdatedAsync(LessonManagerLesson lesson)
        {
            await transaction.CommitAsync();

            return TypedResults.Ok(LessonManagerLessonDto.From(lesson));
        }

        static ValueTask<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnNotFoundAsync(ServiceNotFound notFound) =>
            ValueTask.FromResult<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(TypedResults.NotFound());

        static ValueTask<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnForbiddenAsync(Forbidden forbidden) =>
            ValueTask.FromResult<Results<Ok<LessonManagerLessonDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(ApiResults.Forbidden());
    }

    private static async ValueTask<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound,
        ProblemHttpResult>> SetParticipationAsync(
        [FromRoute] long courseId,
        [FromRoute] long lessonId,
        [FromRoute] long studentId,
        [FromBody] LessonParticipationRequest request,
        [FromServices] ILessonManagerService service,
        [FromServices] LeoClassroom.Persistence.Util.ITransactionProvider transaction)
    {
        if (new LessonParticipationRequest.Validator().Check(request) is { } validationProblem)
        {
            return validationProblem;
        }

        await transaction.BeginTransactionAsync();
        var result = await service.SetParticipationAsync(
            courseId, lessonId, studentId, request.ThumbsUpCount, request.ThumbsDownCount, request.Remark);

        return await result.Match(OnUpdatedAsync, OnNotFoundAsync, OnForbiddenAsync);

        async ValueTask<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnUpdatedAsync(LessonManagerParticipant participant)
        {
            await transaction.CommitAsync();

            return TypedResults.Ok(LessonManagerParticipantDto.From(participant));
        }

        static ValueTask<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnNotFoundAsync(ServiceNotFound notFound) =>
            ValueTask.FromResult<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(TypedResults.NotFound());

        static ValueTask<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound, ProblemHttpResult>>
            OnForbiddenAsync(Forbidden forbidden) =>
            ValueTask.FromResult<Results<Ok<LessonManagerParticipantDto>, ValidationProblem, NotFound,
                ProblemHttpResult>>(ApiResults.Forbidden());
    }
}

public sealed record LessonCreateRequest(string Title, Instant HeldAt, string? Notes)
{
    public sealed class Validator : AbstractValidator<LessonCreateRequest>
    {
        public Validator()
        {
            RuleFor(request => request.Title).NotEmpty().MaximumLength(200);
            RuleFor(request => request.Notes).MaximumLength(10000);
        }
    }
}

public sealed record LessonUpdateRequest(string Title, Instant HeldAt, string? Notes)
{
    public sealed class Validator : AbstractValidator<LessonUpdateRequest>
    {
        public Validator()
        {
            RuleFor(request => request.Title).NotEmpty().MaximumLength(200);
            RuleFor(request => request.Notes).MaximumLength(10000);
        }
    }
}

public sealed record LessonParticipationRequest(int ThumbsUpCount, int ThumbsDownCount, string? Remark)
{
    public sealed class Validator : AbstractValidator<LessonParticipationRequest>
    {
        public Validator()
        {
            RuleFor(request => request.ThumbsUpCount).GreaterThanOrEqualTo(0);
            RuleFor(request => request.ThumbsDownCount).GreaterThanOrEqualTo(0);
            RuleFor(request => request.Remark).MaximumLength(2000);
        }
    }
}

public sealed record LessonManagerLessonDto(
    long Id,
    long CourseId,
    string Title,
    Instant HeldAt,
    string? Notes,
    IReadOnlyCollection<LessonManagerParticipantDto> Participants)
{
    public static LessonManagerLessonDto From(LessonManagerLesson lesson) =>
        new(lesson.Id, lesson.CourseId, lesson.Title, lesson.HeldAt, lesson.Notes,
            lesson.Participants.Select(LessonManagerParticipantDto.From).ToArray());
}

public sealed record LessonManagerParticipantDto(
    long StudentId,
    string StudentNumber,
    string FirstName,
    string LastName,
    string? Class,
    int ThumbsUpCount,
    int ThumbsDownCount,
    string? Remark)
{
    public static LessonManagerParticipantDto From(LessonManagerParticipant participant) =>
        new(participant.StudentId, participant.StudentNumber, participant.FirstName, participant.LastName,
            participant.Class, participant.ThumbsUpCount, participant.ThumbsDownCount, participant.Remark);
}
