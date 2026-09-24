from django.db import transaction

from .models import Membership, Project


@transaction.atomic
def create_project(*, owner, name, description=""):
    project = Project.objects.create(owner=owner, name=name, description=description)
    Membership.objects.create(project=project, user=owner, role=Membership.Role.OWNER)
    return project
