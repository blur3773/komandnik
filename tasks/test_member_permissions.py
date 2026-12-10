import json

from django.contrib.auth import get_user_model
from django.test import TestCase
from projects.models import Membership
from projects.services import create_project
from .models import Task


class MemberTaskPermissionsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner, cls.member, cls.other, cls.editor, cls.outsider = [
            get_user_model().objects.create_user(username=name)
            for name in ("own_owner", "own_member", "own_other", "own_editor", "own_outsider")
        ]
        cls.project = create_project(owner=cls.owner, name="Личные задачи")
        for user, role in [(cls.member,"member"),(cls.other,"member"),(cls.editor,"editor")]:
            Membership.objects.create(project=cls.project, user=user, role=role)
        cls.mine = Task.objects.create(project=cls.project, title="Моя", assignee=cls.member)
        cls.theirs = Task.objects.create(project=cls.project, title="Чужая", assignee=cls.other)

    def send(self, method, path, body=None, user=None):
        self.client.force_login(user or self.member)
        if method == "get":
            return self.client.get(path)
        return getattr(self.client, method)(path, json.dumps(body or {}), content_type="application/json")

    def test_member_creates_task_assigned_to_themselves(self):
        response = self.send("post", f"/api/projects/{self.project.pk}/tasks/", {"title":"Создана мной"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["assignee"]["id"], self.member.pk)

    def test_member_cannot_assign_task_to_others_or_leave_unassigned(self):
        for assignee in (self.other.pk, None, "", True, str(self.member.pk)):
            with self.subTest(assignee=assignee):
                response = self.send("post", f"/api/projects/{self.project.pk}/tasks/", {"title":"Не создавать", "assignee_id":assignee})
                self.assertEqual(response.status_code, 403)
        self.assertEqual(Task.objects.count(), 2)

    def test_member_edits_and_deletes_assigned_task(self):
        path=f"/api/tasks/{self.mine.pk}/"
        response = self.send("patch", path, {"title":"Моя новая", "description":"Описание", "due_date":"2026-12-25", "status":"in_progress"})
        self.assertEqual(response.status_code, 200)
        self.mine.refresh_from_db()
        self.assertEqual((self.mine.title, self.mine.status, self.mine.assignee_id), ("Моя новая", "in_progress", self.member.pk))
        self.assertEqual(self.send("delete",path).status_code,200)
        self.assertFalse(Task.objects.filter(pk=self.mine.pk).exists())

    def test_member_cannot_reassign_or_unassign_own_task(self):
        for assignee in (self.other.pk, None):
            response = self.send("patch",f"/api/tasks/{self.mine.pk}/",{"title":"Не сохранять", "assignee_id":assignee})
            self.assertEqual(response.status_code,403)
        self.mine.refresh_from_db()
        self.assertEqual(self.mine.title,"Моя")
        self.assertEqual(self.mine.assignee_id,self.member.pk)

    def test_foreign_task_can_be_viewed_but_not_modified_deleted_or_claimed(self):
        path=f"/api/tasks/{self.theirs.pk}/"
        self.assertEqual(self.send("get",path).status_code,200)
        for method,url,body in [("patch",path,{"title":"Нельзя"}), ("delete",path,{}),
                                ("patch",path,{"assignee_id":self.member.pk}),
                                ("patch",path+"status/",{"status":"done"})]:
            self.assertEqual(self.send(method,url,body).status_code,403)
        self.theirs.refresh_from_db()
        self.assertEqual(self.theirs.title,"Чужая")

    def test_editor_can_delete_own_task_but_not_other_tasks(self):
        task=Task.objects.create(project=self.project,title="Редактору",assignee=self.editor)
        self.assertEqual(self.send("delete",f"/api/tasks/{task.pk}/",user=self.editor).status_code,200)
        self.assertEqual(self.send("delete",f"/api/tasks/{self.theirs.pk}/",user=self.editor).status_code,403)

    def test_outsider_cannot_create_or_edit_tasks(self):
        self.assertEqual(self.send("post",f"/api/projects/{self.project.pk}/tasks/",{"title":"Нельзя"},user=self.outsider).status_code,404)
        self.assertEqual(self.send("patch",f"/api/tasks/{self.mine.pk}/",{"title":"Нельзя"},user=self.outsider).status_code,404)

    def test_unique_titles_still_apply_to_members(self):
        response=self.send("post",f"/api/projects/{self.project.pk}/tasks/",{"title":"ЧУЖАЯ"})
        self.assertEqual(response.status_code,400)
        self.assertIn("title",response.json()["error"]["fields"])
