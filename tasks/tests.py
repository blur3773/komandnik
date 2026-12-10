import json
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone

from projects.models import Membership
from projects.services import create_project

from .models import Task


class TaskApiTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.owner = User.objects.create_user(username="owner", password="StrongPass123!")
        self.member = User.objects.create_user(username="member", password="StrongPass123!")
        self.other_member = User.objects.create_user(
            username="other_member", password="StrongPass123!"
        )
        self.outsider = User.objects.create_user(username="outsider", password="StrongPass123!")
        self.project = create_project(owner=self.owner, name="Командник")
        Membership.objects.create(project=self.project, user=self.member)
        Membership.objects.create(project=self.project, user=self.other_member)

    def request_json(self, method, path, payload=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(payload or {}),
            content_type="application/json",
        )

    def create_task(self, **overrides):
        values = {
            "project": self.project,
            "title": "Подготовить интерфейс",
            "assignee": self.member,
            "status": Task.Status.TODO,
        }
        values.update(overrides)
        return Task.objects.create(**values)

    def test_owner_can_create_task(self):
        self.client.force_login(self.owner)

        response = self.request_json(
            "post",
            f"/api/projects/{self.project.id}/tasks/",
            {
                "title": "Создать API",
                "description": "Реализовать методы",
                "assignee_id": self.member.id,
                "due_date": timezone.localdate().isoformat(),
            },
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["status"], Task.Status.TODO)
        self.assertEqual(Task.objects.get().assignee, self.member)

    def test_assignee_must_belong_to_project(self):
        self.client.force_login(self.owner)

        response = self.request_json(
            "post",
            f"/api/projects/{self.project.id}/tasks/",
            {"title": "Некорректная задача", "assignee_id": self.outsider.id},
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("assignee_id", response.json()["error"]["fields"])

    def test_member_cannot_create_task_for_another_person(self):
        self.client.force_login(self.member)

        response = self.request_json(
            "post",
            f"/api/projects/{self.project.id}/tasks/",
            {"title": "Нельзя создать", "assignee_id": self.owner.pk},
        )

        self.assertEqual(response.status_code, 403)

    def test_assignee_can_change_status(self):
        task = self.create_task()
        self.client.force_login(self.member)

        response = self.request_json(
            "patch", f"/api/tasks/{task.id}/status/", {"status": Task.Status.IN_PROGRESS}
        )

        self.assertEqual(response.status_code, 200)
        task.refresh_from_db()
        self.assertEqual(task.status, Task.Status.IN_PROGRESS)

    def test_unassigned_member_cannot_change_status(self):
        task = self.create_task()
        self.client.force_login(self.other_member)

        response = self.request_json(
            "patch", f"/api/tasks/{task.id}/status/", {"status": Task.Status.DONE}
        )

        self.assertEqual(response.status_code, 403)

    def test_outsider_cannot_open_task(self):
        task = self.create_task()
        self.client.force_login(self.outsider)

        response = self.client.get(f"/api/tasks/{task.id}/")

        self.assertEqual(response.status_code, 404)

    def test_filters_and_overdue_flag(self):
        yesterday = timezone.localdate() - timedelta(days=1)
        overdue = self.create_task(title="Просрочена", due_date=yesterday)
        self.create_task(title="Готова", due_date=yesterday, status=Task.Status.DONE)
        self.create_task(title="Без срока", due_date=None, assignee=self.other_member)
        self.client.force_login(self.member)

        response = self.client.get(
            f"/api/projects/{self.project.id}/tasks/?overdue=true&assignee={self.member.id}"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.json()["data"]], [overdue.id])
        self.assertTrue(response.json()["data"][0]["is_overdue"])

    def test_completed_task_is_not_overdue(self):
        yesterday = timezone.localdate() - timedelta(days=1)
        task = self.create_task(due_date=yesterday, status=Task.Status.DONE)

        self.assertFalse(task.is_overdue)

    def test_removing_member_unassigns_tasks(self):
        task = self.create_task()
        self.client.force_login(self.owner)

        response = self.client.delete(
            f"/api/projects/{self.project.id}/members/{self.member.id}/"
        )

        self.assertEqual(response.status_code, 200)
        task.refresh_from_db()
        self.assertIsNone(task.assignee)
