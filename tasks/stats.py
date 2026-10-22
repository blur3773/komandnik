from django.core.cache import cache
from django.db.models import Count, Q
from django.utils import timezone
from .models import Task


def stats_key(project_id):
    return f"project:{project_id}:stats:{timezone.localdate().isoformat()}"


def invalidate_stats(project_id):
    cache.delete(stats_key(project_id))


def project_stats(project_id):
    from django.conf import settings
    key = stats_key(project_id)
    result = cache.get(key)
    if result is None:
        result = Task.objects.filter(project_id=project_id).aggregate(
            total=Count("id"),
            in_progress=Count("id", filter=Q(status=Task.Status.IN_PROGRESS)),
            done=Count("id", filter=Q(status=Task.Status.DONE)),
            overdue=Count("id", filter=Q(due_date__lt=timezone.localdate()) & ~Q(status=Task.Status.DONE)),
        )
        cache.set(key, result, settings.TASK_STATS_TTL)
    return result
