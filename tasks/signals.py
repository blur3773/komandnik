from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver
from .models import Task
from .stats import invalidate_stats


@receiver(post_save, sender=Task)
@receiver(post_delete, sender=Task)
def clear_project_aggregates(sender, instance, **kwargs):
    invalidate_stats(instance.project_id)
