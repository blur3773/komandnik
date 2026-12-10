from datetime import date

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from common.api import (
    api_login_required,
    error,
    method_not_allowed,
    parse_json,
    success,
    validation_fields,
)
from projects.views import get_accessible_project
from projects.permissions import can_delete_task, can_edit_task, can_edit_tasks

from .models import Task
from .stats import invalidate_stats, project_stats


def save_task(task):
    try:
        with transaction.atomic():
            task.full_clean()
            task.save()
    except IntegrityError:
        # A concurrent request can claim the title after full_clean has passed.
        duplicate = Task.objects.filter(project_id=task.project_id, title_key=task.title_key)
        if task.pk:
            duplicate = duplicate.exclude(pk=task.pk)
        if duplicate.exists():
            raise ValidationError({"title": Task.DUPLICATE_TITLE_MESSAGE})
        raise


def serialize_task(task):
    return {
        "id": task.id,
        "project_id": task.project_id,
        "title": task.title,
        "description": task.description,
        "assignee": (
            {"id": task.assignee_id, "username": task.assignee.get_username()}
            if task.assignee_id
            else None
        ),
        "due_date": task.due_date.isoformat() if task.due_date else None,
        "status": task.status,
        "is_overdue": task.is_overdue,
        "created_at": task.created_at.isoformat(),
        "updated_at": task.updated_at.isoformat(),
    }


def parse_due_date(value):
    if value is None or value == "":
        return None, None
    if not isinstance(value, str):
        return None, "Используйте строку YYYY-MM-DD."
    try:
        return date.fromisoformat(str(value)), None
    except ValueError:
        return None, "Используйте формат YYYY-MM-DD."


def apply_task_fields(task, payload, *, partial):
    fields = {}
    if not partial or "title" in payload:
        title = str(payload.get("title", "")).strip()
        if not title:
            fields["title"] = ["Обязательное поле."]
        elif len(title) > 200:
            fields["title"] = ["Не более 200 символов."]
        else:
            task.title = title
    if "description" in payload:
        task.description = str(payload["description"]).strip()
    if "status" in payload:
        status = payload["status"]
        if status not in Task.Status.values:
            fields["status"] = ["Недопустимый статус."]
        else:
            task.status = status
    if "due_date" in payload:
        due_date, due_error = parse_due_date(payload["due_date"])
        if due_error:
            fields["due_date"] = [due_error]
        else:
            task.due_date = due_date
    if "assignee_id" in payload:
        assignee_id = payload["assignee_id"]
        if assignee_id is None or assignee_id == "":
            task.assignee = None
        elif type(assignee_id) is not int or assignee_id <= 0:
            fields["assignee_id"] = ["Ожидается положительный целочисленный идентификатор."]
        else:
            membership = task.project.memberships.select_related("user").filter(
                user_id=assignee_id
            ).first()
            if membership is None:
                fields["assignee_id"] = ["Пользователь не состоит в проекте."]
            else:
                task.assignee = membership.user
    return fields


def prepare_member_payload(project, user, payload):
    if can_edit_tasks(project, user):
        return payload, None
    # A member cannot create on behalf of someone else or reassign their task.
    assignee_id = payload.get("assignee_id", user.id)
    if type(assignee_id) is not int or assignee_id != user.id:
        return None, error("permission_denied", "Участник может назначать задачи только себе.",
                           status=403, fields={"assignee_id": ["Исполнителем должны быть вы."]})
    return {**payload, "assignee_id": user.id}, None


def get_accessible_task(user, task_id):
    task = Task.objects.select_related("project", "assignee", "project__owner").filter(
        id=task_id
    ).first()
    if task is None:
        return None
    project = get_accessible_project(user, task.project_id)
    if project is None:
        return None
    task.project = project
    return task


@api_login_required
def task_collection(request, project_id):
    project = get_accessible_project(request.user, project_id)
    if project is None:
        return error("not_found", "Проект не найден.", status=404)

    if request.method == "GET":
        tasks = project.tasks.select_related("assignee")
        status_filter = request.GET.get("status")
        if status_filter:
            if status_filter not in Task.Status.values:
                return error(
                    "validation_error",
                    "Недопустимое значение фильтра status.",
                    fields={"status": ["Недопустимый статус."]},
                )
            tasks = tasks.filter(status=status_filter)

        assignee = request.GET.get("assignee")
        if assignee:
            if not assignee.isdigit():
                return error(
                    "validation_error",
                    "Недопустимое значение фильтра assignee.",
                    fields={"assignee": ["Ожидается идентификатор пользователя."]},
                )
            tasks = tasks.filter(assignee_id=int(assignee))

        overdue = request.GET.get("overdue")
        if overdue:
            if overdue not in {"true", "false"}:
                return error(
                    "validation_error",
                    "Недопустимое значение фильтра overdue.",
                    fields={"overdue": ["Ожидается true или false."]},
                )
            today = timezone.localdate()
            overdue_query = Q(due_date__lt=today) & ~Q(status=Task.Status.DONE)
            tasks = tasks.filter(overdue_query if overdue == "true" else ~overdue_query)

        return success([serialize_task(task) for task in tasks])

    if request.method == "POST":
        payload, parse_error = parse_json(request)
        if parse_error:
            return parse_error
        payload, permission_error = prepare_member_payload(project, request.user, payload)
        if permission_error:
            return permission_error
        task = Task(project=project)
        fields = apply_task_fields(task, payload, partial=False)
        if fields:
            return error("validation_error", "Исправьте ошибки в полях.", fields=fields)
        try:
            save_task(task)
        except ValidationError as exc:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields=validation_fields(exc),
            )
        invalidate_stats(project.id)
        return success(serialize_task(task), status=201)

    return method_not_allowed(["GET", "POST"])


@api_login_required
def task_item(request, task_id):
    task = get_accessible_task(request.user, task_id)
    if task is None:
        return error("not_found", "Задача не найдена.", status=404)

    if request.method == "GET":
        return success(serialize_task(task))

    if request.method == "PATCH" and not can_edit_task(task, request.user):
        return error("permission_denied", "Недостаточно прав.", status=403)
    if request.method == "DELETE" and not can_delete_task(task, request.user):
        return error("permission_denied", "Недостаточно прав.", status=403)

    if request.method == "PATCH":
        payload, parse_error = parse_json(request)
        if parse_error:
            return parse_error
        payload, permission_error = prepare_member_payload(task.project, request.user, payload)
        if permission_error:
            return permission_error
        fields = apply_task_fields(task, payload, partial=True)
        if fields:
            return error("validation_error", "Исправьте ошибки в полях.", fields=fields)
        try:
            save_task(task)
        except ValidationError as exc:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields=validation_fields(exc),
            )
        invalidate_stats(task.project_id)
        return success(serialize_task(task))

    if request.method == "DELETE":
        invalidate_stats(task.project_id)
        task.delete()
        return success(None)

    return method_not_allowed(["GET", "PATCH", "DELETE"])


@api_login_required
def task_status(request, task_id):
    if request.method != "PATCH":
        return method_not_allowed(["PATCH"])
    task = get_accessible_task(request.user, task_id)
    if task is None:
        return error("not_found", "Задача не найдена.", status=404)
    is_assignee = task.assignee_id == request.user.id
    if not (can_edit_tasks(task.project, request.user) or is_assignee):
        return error("permission_denied", "Недостаточно прав.", status=403)

    payload, parse_error = parse_json(request)
    if parse_error:
        return parse_error
    status_value = payload.get("status")
    if status_value not in Task.Status.values:
        return error(
            "validation_error",
            "Исправьте ошибки в полях.",
            fields={"status": ["Недопустимый статус."]},
        )
    task.status = status_value
    task.save(update_fields=["status", "updated_at"])
    invalidate_stats(task.project_id)
    return success(serialize_task(task))


@api_login_required
def task_stats(request, project_id):
    if request.method != "GET":
        return method_not_allowed(["GET"])
    if get_accessible_project(request.user, project_id) is None:
        return error("not_found", "Проект не найден.", status=404)
    return success(project_stats(project_id))
