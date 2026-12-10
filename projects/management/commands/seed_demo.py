"""Opt-in, repeatable demonstration dataset; never run implicitly on deployment."""
import os
from datetime import timedelta
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from projects.models import Membership
from projects.services import create_project
from tasks.models import Task


class Command(BaseCommand):
    help = 'Create 20 demo users, 10 projects, 500 tasks (requires --confirm-demo).'

    def add_arguments(self, parser):
        parser.add_argument('--confirm-demo', action='store_true')

    @transaction.atomic
    def handle(self, *args, **options):
        if not options['confirm_demo']:
            raise CommandError('Use only on an isolated demo DB, with --confirm-demo.')
        password = os.environ.get('DEMO_PASSWORD', '')
        if len(password) < 12:
            raise CommandError('Set DEMO_PASSWORD (at least 12 characters).')
        User = get_user_model()
        if User.objects.filter(username__startswith='load_user_').exists():
            raise CommandError('Demo users already exist; use a new isolated DB.')
        users = [User.objects.create_user(username=f'load_user_{i}', password=password) for i in range(20)]
        for p in range(10):
            project = create_project(owner=users[0], name=f'Учебный проект {p + 1}', description='Демонстрация и нагрузочная проверка')
            Membership.objects.bulk_create([Membership(project=project, user=user) for user in users[1:]])
            Task.objects.bulk_create([Task(project=project, title=f'Задача {i + 1}', title_key=Task.normalize_title(f'Задача {i + 1}'), description='Тестовый пример', assignee=users[i % 20],
                status=['todo', 'in_progress', 'done'][i % 3], due_date=timezone.localdate() + timedelta(days=i % 7 - 3)) for i in range(50)])
        self.stdout.write(self.style.SUCCESS('Created 20 users, 10 projects, 500 tasks.'))
