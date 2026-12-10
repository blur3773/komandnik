import json
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase

from projects.services import create_project
from .models import Task


class UniqueTaskTitleTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user(username="title_owner")
        cls.project = create_project(owner=cls.owner, name="Первый")
        cls.existing = Task.objects.create(project=cls.project, title="Задача 1", status="done")

    def setUp(self):
        self.client.force_login(self.owner)

    def send(self, method, url, payload):
        return getattr(self.client, method)(url, json.dumps(payload), content_type="application/json")

    def assert_duplicate(self, response):
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["fields"], {"title": [Task.DUPLICATE_TITLE_MESSAGE]})

    def test_create_rejects_duplicate_including_cyrillic_case_and_outer_spaces(self):
        for title in ["Задача 1", "ЗАДАЧА 1", "  задача 1  "]:
            with self.subTest(title=title):
                response = self.send("post", f"/api/projects/{self.project.pk}/tasks/", {"title": title})
                self.assert_duplicate(response)
        self.assertEqual(Task.objects.count(), 1)

    def test_edit_cannot_claim_another_tasks_title_or_save_other_changes(self):
        task = Task.objects.create(project=self.project, title="Другая", description="Исходное")
        response = self.send("patch", f"/api/tasks/{task.pk}/", {"title": "ЗАДАЧА 1", "description": "Изменённое"})
        self.assert_duplicate(response)
        task.refresh_from_db()
        self.assertEqual((task.title, task.description), ("Другая", "Исходное"))

    def test_edit_keeps_own_title_and_can_change_case(self):
        for payload in [{"description": "Новое описание"}, {"title": "ЗАДАЧА 1"}]:
            response = self.send("patch", f"/api/tasks/{self.existing.pk}/", payload)
            self.assertEqual(response.status_code, 200)

    def test_different_project_allows_same_title(self):
        project = create_project(owner=self.owner, name="Второй")
        response = self.send("post", f"/api/projects/{project.pk}/tasks/", {"title": "ЗАДАЧА 1"})
        self.assertEqual(response.status_code, 201)

    def test_database_enforces_uniqueness_without_form_validation(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Task.objects.create(project=self.project, title=" задача 1 ")

    def test_concurrent_conflict_returns_field_error_after_validation_passes(self):
        # Simulate the duplicate appearing between validation and INSERT/UPDATE.
        task = Task.objects.create(project=self.project, title="Другая")
        with patch.object(Task, "full_clean"):
            self.assert_duplicate(self.send("post", f"/api/projects/{self.project.pk}/tasks/", {"title": "Задача 1"}))
            self.assert_duplicate(self.send("patch", f"/api/tasks/{task.pk}/", {"title": "Задача 1"}))
        task.refresh_from_db()
        self.assertEqual(task.title, "Другая")


class UniqueTaskTitleMigrationTests(TransactionTestCase):
    def test_legacy_duplicates_are_renamed_without_losing_tasks(self):
        executor = MigrationExecutor(connection)
        old_target = [("tasks", "0001_initial")]
        new_target = [("tasks", "0002_unique_task_titles")]
        try:
            executor.migrate(old_target)
            apps = executor.loader.project_state(old_target).apps
            owner = apps.get_model("auth", "User").objects.create(username="migration_owner")
            project = apps.get_model("projects", "Project").objects.create(owner_id=owner.pk, name="Тест")
            OldTask = apps.get_model("tasks", "Task")
            first = OldTask.objects.create(project_id=project.pk, title="Задача")
            duplicate = OldTask.objects.create(project_id=project.pk, title=" ЗАДАЧА ", description="Сохранить", status="done")
            reserved_title = f"ЗАДАЧА (№{duplicate.pk})"
            reserved = OldTask.objects.create(project_id=project.pk, title=reserved_title)
            long_title = "Я" * 200
            OldTask.objects.create(project_id=project.pk, title=long_title)
            long_duplicate = OldTask.objects.create(project_id=project.pk, title=long_title)

            executor = MigrationExecutor(connection)
            executor.migrate(new_target)
            NewTask = executor.loader.project_state(new_target).apps.get_model("tasks", "Task")
            tasks = NewTask.objects.filter(project_id=project.pk)
            self.assertEqual(tasks.count(), 5)
            self.assertEqual(tasks.get(pk=first.pk).title, "Задача")
            self.assertEqual(tasks.get(pk=reserved.pk).title, reserved_title)
            renamed = tasks.get(pk=duplicate.pk)
            self.assertNotEqual(renamed.title, reserved_title)
            self.assertEqual((renamed.description, renamed.status), ("Сохранить", "done"))
            self.assertLessEqual(len(tasks.get(pk=long_duplicate.pk).title), 200)
            keys = list(tasks.values_list("title_key", flat=True))
            self.assertEqual(len(keys), len(set(keys)))
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
