from .models import Membership


def project_role(project, user):
    if project.owner_id == user.id:
        return Membership.Role.OWNER
    if hasattr(project, "member_role"):
        return project.member_role
    return project.memberships.filter(user=user).values_list("role", flat=True).first()


def can_edit_tasks(project, user):
    return project_role(project, user) in (Membership.Role.OWNER, Membership.Role.EDITOR)


def can_edit_task(task, user):
    return can_edit_tasks(task.project, user) or task.assignee_id == user.id


def can_delete_task(task, user):
    return task.project.owner_id == user.id or task.assignee_id == user.id
