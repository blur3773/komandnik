from django.contrib.auth import get_user_model
from django.db.models import Q

from common.api import api_login_required, error, method_not_allowed, parse_json, success

from .models import Membership, Project
from .services import create_project


def accessible_projects(user):
    return (
        Project.objects.filter(Q(owner=user) | Q(memberships__user=user))
        .select_related("owner")
        .distinct()
    )


def get_accessible_project(user, project_id):
    return accessible_projects(user).filter(id=project_id).first()


def serialize_project(project):
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "owner": {
            "id": project.owner_id,
            "username": project.owner.get_username(),
        },
        "current_user_role": "owner" if getattr(project, "is_current_owner", False) else None,
        "created_at": project.created_at.isoformat(),
        "updated_at": project.updated_at.isoformat(),
    }


def serialize_project_for(project, user):
    data = serialize_project(project)
    data["current_user_role"] = "owner" if project.owner_id == user.id else "member"
    return data


def serialize_membership(membership):
    return {
        "id": membership.id,
        "role": membership.role,
        "user": {
            "id": membership.user_id,
            "username": membership.user.get_username(),
            "email": membership.user.email,
        },
        "created_at": membership.created_at.isoformat(),
    }


@api_login_required
def project_collection(request):
    if request.method == "GET":
        projects = accessible_projects(request.user)
        return success([serialize_project_for(project, request.user) for project in projects])

    if request.method == "POST":
        payload, parse_error = parse_json(request)
        if parse_error:
            return parse_error
        name = str(payload.get("name", "")).strip()
        description = str(payload.get("description", "")).strip()
        if not name:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields={"name": ["Обязательное поле."]},
            )
        if len(name) > 200:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields={"name": ["Не более 200 символов."]},
            )
        project = create_project(owner=request.user, name=name, description=description)
        return success(serialize_project_for(project, request.user), status=201)

    return method_not_allowed(["GET", "POST"])


@api_login_required
def project_item(request, project_id):
    project = get_accessible_project(request.user, project_id)
    if project is None:
        return error("not_found", "Проект не найден.", status=404)

    if request.method == "GET":
        return success(serialize_project_for(project, request.user))

    if request.method in {"PATCH", "DELETE"} and project.owner_id != request.user.id:
        return error("permission_denied", "Недостаточно прав.", status=403)

    if request.method == "PATCH":
        payload, parse_error = parse_json(request)
        if parse_error:
            return parse_error
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                return error(
                    "validation_error",
                    "Исправьте ошибки в полях.",
                    fields={"name": ["Обязательное поле."]},
                )
            if len(name) > 200:
                return error(
                    "validation_error",
                    "Исправьте ошибки в полях.",
                    fields={"name": ["Не более 200 символов."]},
                )
            project.name = name
        if "description" in payload:
            project.description = str(payload["description"]).strip()
        project.save()
        return success(serialize_project_for(project, request.user))

    if request.method == "DELETE":
        project.delete()
        return success(None)

    return method_not_allowed(["GET", "PATCH", "DELETE"])


@api_login_required
def member_collection(request, project_id):
    project = get_accessible_project(request.user, project_id)
    if project is None:
        return error("not_found", "Проект не найден.", status=404)

    if request.method == "GET":
        memberships = project.memberships.select_related("user")
        return success([serialize_membership(item) for item in memberships])

    if request.method == "POST":
        if project.owner_id != request.user.id:
            return error("permission_denied", "Недостаточно прав.", status=403)
        payload, parse_error = parse_json(request)
        if parse_error:
            return parse_error
        username = str(payload.get("username", "")).strip()
        if not username:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields={"username": ["Обязательное поле."]},
            )
        User = get_user_model()
        user = User.objects.filter(username=username).first()
        if user is None:
            return error(
                "validation_error",
                "Исправьте ошибки в полях.",
                fields={"username": ["Пользователь не найден."]},
            )
        membership, created = Membership.objects.get_or_create(
            project=project,
            user=user,
            defaults={"role": Membership.Role.MEMBER},
        )
        if not created:
            return error("member_exists", "Пользователь уже состоит в проекте.", status=409)
        membership = Membership.objects.select_related("user").get(pk=membership.pk)
        return success(serialize_membership(membership), status=201)

    return method_not_allowed(["GET", "POST"])


@api_login_required
def member_item(request, project_id, user_id):
    if request.method != "DELETE":
        return method_not_allowed(["DELETE"])
    project = get_accessible_project(request.user, project_id)
    if project is None:
        return error("not_found", "Проект не найден.", status=404)
    if project.owner_id != request.user.id:
        return error("permission_denied", "Недостаточно прав.", status=403)
    if user_id == project.owner_id:
        return error("owner_cannot_be_removed", "Нельзя удалить владельца проекта.", status=409)
    membership = project.memberships.filter(user_id=user_id).first()
    if membership is None:
        return error("not_found", "Участник не найден.", status=404)
    project.tasks.filter(assignee_id=user_id).update(assignee=None)
    membership.delete()
    return success(None)
