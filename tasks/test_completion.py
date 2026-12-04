import json
from datetime import timedelta
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from projects.models import Membership, Project
from projects.services import create_project
from .models import Task
from .stats import project_stats


class CompletionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.owner = User.objects.create_user('qa_owner', password='Secure-QA-pass89')
        cls.member = User.objects.create_user('qa_member', password='Secure-QA-pass89')
        cls.project = create_project(owner=cls.owner, name='QA')
        Membership.objects.create(project=cls.project, user=cls.member)

    def setUp(self):
        cache.clear()
        self.client.force_login(self.owner)

    def send(self, method, url, body):
        return getattr(self.client, method)(url, json.dumps(body), content_type='application/json')

    def test_bad_assignee_types_and_dates_are_400_not_500(self):
        for field, values in [('assignee_id', [[], {}, True, 'bad', -1]), ('due_date', [[], {}, 123, '2026-99-99'])]:
            for value in values:
                with self.subTest(field=field, value=value):
                    response = self.send('post', f'/api/projects/{self.project.id}/tasks/', {'title': 'Task', field: value})
                    self.assertEqual(response.status_code, 400)

    def test_task_update_clear_fields_delete(self):
        task = Task.objects.create(project=self.project, title='Old', assignee=self.member, due_date=timezone.localdate())
        url = f'/api/tasks/{task.id}/'
        response = self.send('patch', url, {'title': 'New', 'assignee_id': None, 'due_date': None})
        self.assertEqual(response.status_code, 200)
        task.refresh_from_db()
        self.assertEqual(task.title, 'New')
        self.assertIsNone(task.assignee_id)
        self.assertIsNone(task.due_date)
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertFalse(Task.objects.filter(pk=task.pk).exists())

    def test_invalid_patch_is_not_saved(self):
        task = Task.objects.create(project=self.project, title='Old')
        response = self.send('patch', f'/api/tasks/{task.id}/', {'title': 'New', 'status': 'unknown'})
        self.assertEqual(response.status_code, 400)
        task.refresh_from_db()
        self.assertEqual(task.title, 'Old')

    def test_project_update_and_cascade_delete(self):
        Task.objects.create(project=self.project, title='Task')
        url = f'/api/projects/{self.project.id}/'
        self.assertEqual(self.send('patch', url, {'name': 'Updated'}).status_code, 200)
        self.assertEqual(Project.objects.get(pk=self.project.pk).name, 'Updated')
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertFalse(Membership.objects.filter(project_id=self.project.pk).exists())
        self.assertFalse(Task.objects.filter(project_id=self.project.pk).exists())

    def test_cached_stats_use_one_query_then_zero(self):
        Task.objects.create(project=self.project, title='Late', due_date=timezone.localdate() - timedelta(days=1))
        with self.assertNumQueries(1):
            result = project_stats(self.project.id)
        self.assertEqual(result['overdue'], 1)
        with self.assertNumQueries(0):
            self.assertEqual(project_stats(self.project.id), result)

    def test_api_writes_invalidate_stats(self):
        url = f'/api/projects/{self.project.id}/stats/'
        self.assertEqual(self.client.get(url).json()['data']['total'], 0)
        task = self.send('post', f'/api/projects/{self.project.id}/tasks/', {'title': 'Fresh'}).json()['data']
        self.assertEqual(self.client.get(url).json()['data']['total'], 1)
        self.send('patch', f"/api/tasks/{task['id']}/status/", {'status': 'done'})
        self.assertEqual(self.client.get(url).json()['data']['done'], 1)
        self.client.delete(f"/api/tasks/{task['id']}/")
        self.assertEqual(self.client.get(url).json()['data']['total'], 0)

    def test_cache_cannot_bypass_membership(self):
        url = f'/api/projects/{self.project.id}/stats/'
        self.assertEqual(self.client.get(url).status_code, 200)
        self.client.force_login(self.member)
        self.assertEqual(self.client.get(url).status_code, 200)
        Membership.objects.filter(user=self.member, project=self.project).delete()
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_regular_member_cannot_edit_or_delete(self):
        task = Task.objects.create(project=self.project, title='Task')
        self.client.force_login(self.member)
        for url in [f'/api/tasks/{task.id}/', f'/api/projects/{self.project.id}/']:
            self.assertEqual(self.send('patch', url, {'title': 'No', 'name': 'No'}).status_code, 403)
            self.assertEqual(self.client.delete(url).status_code, 403)
