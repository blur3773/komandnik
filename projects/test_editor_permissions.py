import json

from django.contrib.auth import get_user_model
from django.test import TestCase

from tasks.models import Task
from .models import Membership
from .services import create_project


class EditorPermissionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.owner, cls.editor, cls.member, cls.outsider = [
            User.objects.create_user(username=name)
            for name in ("role_owner", "role_editor", "role_member", "role_outsider")
        ]
        cls.project = create_project(owner=cls.owner, name="Роли")
        Membership.objects.create(project=cls.project, user=cls.editor, role="editor")
        Membership.objects.create(project=cls.project, user=cls.member)
        cls.task = Task.objects.create(project=cls.project, title="Общая задача", assignee=cls.member)

    def send(self, user, method, path, body=None):
        self.client.force_login(user)
        return getattr(self.client, method)(path, json.dumps(body or {}), content_type="application/json")

    def test_owner_can_add_editor(self):
        response = self.send(self.owner, "post", f"/api/projects/{self.project.pk}/members/",
                             {"username": self.outsider.username, "role": "editor"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["role"], "editor")

    def test_owner_can_promote_and_revoke_editor_permissions_immediately(self):
        path = f"/api/projects/{self.project.pk}/members/{self.member.pk}/"
        tasks = f"/api/projects/{self.project.pk}/tasks/"
        self.assertEqual(self.send(self.owner, "patch", path, {"role": "editor"}).status_code, 200)
        self.assertEqual(self.send(self.member, "post", tasks, {"title": "Создана редактором"}).status_code, 201)
        self.assertEqual(self.send(self.owner, "patch", path, {"role": "member"}).status_code, 200)
        self.assertEqual(self.send(self.member, "post", tasks, {"title": "Запрещена", "assignee_id": self.editor.pk}).status_code, 403)
        self.assertEqual(self.send(self.member, "patch", f"/api/tasks/{self.task.pk}/", {"assignee_id": self.editor.pk}).status_code, 403)
        # A regular assignee still keeps the original permission to change status.
        self.assertEqual(self.send(self.member, "patch", f"/api/tasks/{self.task.pk}/status/", {"status": "done"}).status_code, 200)

    def test_editor_can_create_edit_and_change_status_of_others_tasks(self):
        created = self.send(self.editor, "post", f"/api/projects/{self.project.pk}/tasks/", {"title": "Новая"})
        self.assertEqual(created.status_code, 201)
        response = self.send(self.editor, "patch", f"/api/tasks/{self.task.pk}/", {
            "title": "Отредактирована", "description": "Описание", "assignee_id": self.editor.pk,
            "due_date": "2026-12-20", "status": "in_progress",
        })
        self.assertEqual(response.status_code, 200)
        self.task.refresh_from_db()
        self.assertEqual((self.task.title, self.task.assignee_id, self.task.status), ("Отредактирована", self.editor.pk, "in_progress"))
        self.assertEqual(self.send(self.editor, "patch", f"/api/tasks/{created.json()['data']['id']}/status/", {"status": "done"}).status_code, 200)

    def test_editor_cannot_delete_tasks_or_manage_project(self):
        for method, path, payload in [
            ("delete", f"/api/tasks/{self.task.pk}/", {}),
            ("patch", f"/api/projects/{self.project.pk}/", {"name": "Запрещено"}),
            ("delete", f"/api/projects/{self.project.pk}/", {}),
            ("post", f"/api/projects/{self.project.pk}/members/", {"username": self.outsider.username}),
            ("delete", f"/api/projects/{self.project.pk}/members/{self.member.pk}/", {}),
        ]:
            with self.subTest(method=method, path=path):
                self.assertEqual(self.send(self.editor, method, path, payload).status_code, 403)

    def test_members_and_editors_cannot_change_anyones_role(self):
        for actor in (self.editor, self.member):
            for target in (self.editor, self.member):
                response = self.send(actor, "patch", f"/api/projects/{self.project.pk}/members/{target.pk}/", {"role": "editor"})
                self.assertEqual(response.status_code, 403)
        self.assertEqual(Membership.objects.get(project=self.project, user=self.member).role, "member")

    def test_owner_role_is_protected_and_invalid_roles_are_rejected(self):
        self.assertEqual(self.send(self.owner, "patch", f"/api/projects/{self.project.pk}/members/{self.owner.pk}/", {"role": "member"}).status_code, 409)
        for role in ("owner", "admin", None, [], {}):
            for method, path, payload in [
                ("patch", f"/api/projects/{self.project.pk}/members/{self.member.pk}/", {"role": role}),
                ("post", f"/api/projects/{self.project.pk}/members/", {"username": self.outsider.username, "role": role}),
            ]:
                with self.subTest(role=role, method=method):
                    response = self.send(self.owner, method, path, payload)
                    self.assertEqual(response.status_code, 400)
                    self.assertIn("role", response.json()["error"]["fields"])

    def test_project_list_and_detail_report_editor_role(self):
        self.client.force_login(self.editor)
        self.assertEqual(self.client.get("/api/projects/").json()["data"][0]["current_user_role"], "editor")
        self.assertEqual(self.client.get(f"/api/projects/{self.project.pk}/").json()["data"]["current_user_role"], "editor")

    def test_permissions_are_scoped_to_project_and_removed_editors_lose_access(self):
        other = create_project(owner=self.owner, name="Другой")
        Membership.objects.create(project=other, user=self.editor)
        task = Task.objects.create(project=other, title="Чужая задача")
        self.assertEqual(self.send(self.editor, "post", f"/api/projects/{other.pk}/tasks/", {"title": "Нет", "assignee_id": self.owner.pk}).status_code, 403)
        self.assertEqual(self.send(self.editor, "patch", f"/api/tasks/{task.pk}/", {"title": "Нет"}).status_code, 403)
        self.assertEqual(self.send(self.outsider, "patch", f"/api/tasks/{self.task.pk}/", {"title": "Нет"}).status_code, 404)
        self.send(self.owner, "delete", f"/api/projects/{self.project.pk}/members/{self.editor.pk}/")
        self.assertEqual(self.send(self.editor, "patch", f"/api/tasks/{self.task.pk}/", {"title": "Нет"}).status_code, 404)

    def test_editor_must_respect_unique_task_titles(self):
        response = self.send(self.editor, "post", f"/api/projects/{self.project.pk}/tasks/", {"title": self.task.title.upper()})
        self.assertEqual(response.status_code, 400)
        self.assertIn("title", response.json()["error"]["fields"])
