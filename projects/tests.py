import json

from django.contrib.auth import get_user_model
from django.test import TestCase

from .models import Membership, Project
from .services import create_project


class ProjectApiTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.owner = User.objects.create_user(username="owner", password="StrongPass123!")
        self.member = User.objects.create_user(username="member", password="StrongPass123!")
        self.outsider = User.objects.create_user(username="outsider", password="StrongPass123!")

    def request_json(self, method, path, payload=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(payload or {}),
            content_type="application/json",
        )

    def test_project_creation_adds_owner_membership(self):
        self.client.force_login(self.owner)

        response = self.request_json(
            "post", "/api/projects/", {"name": "Командник", "description": "Учебный проект"}
        )

        self.assertEqual(response.status_code, 201)
        project = Project.objects.get()
        membership = Membership.objects.get(project=project, user=self.owner)
        self.assertEqual(membership.role, Membership.Role.OWNER)

    def test_only_accessible_projects_are_listed(self):
        own_project = create_project(owner=self.owner, name="Первый")
        other_project = create_project(owner=self.outsider, name="Чужой")
        Membership.objects.create(project=other_project, user=self.member)
        self.client.force_login(self.member)

        response = self.client.get("/api/projects/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.json()["data"]], [other_project.id])
        self.assertNotEqual(own_project.id, other_project.id)

    def test_outsider_cannot_open_project(self):
        project = create_project(owner=self.owner, name="Закрытый")
        self.client.force_login(self.outsider)

        response = self.client.get(f"/api/projects/{project.id}/")

        self.assertEqual(response.status_code, 404)

    def test_owner_can_add_member_but_duplicate_returns_conflict(self):
        project = create_project(owner=self.owner, name="Проект")
        self.client.force_login(self.owner)
        path = f"/api/projects/{project.id}/members/"

        created = self.request_json("post", path, {"username": self.member.username})
        duplicate = self.request_json("post", path, {"username": self.member.username})

        self.assertEqual(created.status_code, 201)
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(Membership.objects.filter(project=project, user=self.member).count(), 1)

    def test_regular_member_cannot_add_people(self):
        project = create_project(owner=self.owner, name="Проект")
        Membership.objects.create(project=project, user=self.member)
        self.client.force_login(self.member)

        response = self.request_json(
            "post",
            f"/api/projects/{project.id}/members/",
            {"username": self.outsider.username},
        )

        self.assertEqual(response.status_code, 403)

    def test_owner_cannot_be_removed(self):
        project = create_project(owner=self.owner, name="Проект")
        self.client.force_login(self.owner)

        response = self.client.delete(
            f"/api/projects/{project.id}/members/{self.owner.id}/"
        )

        self.assertEqual(response.status_code, 409)
