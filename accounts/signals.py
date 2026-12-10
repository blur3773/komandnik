from django.conf import settings
from django.db.models.signals import pre_save
from django.dispatch import receiver

from .usernames import normalize_username


@receiver(pre_save, sender=settings.AUTH_USER_MODEL)
def normalize_user_login(sender, instance, raw=False, update_fields=None, **kwargs):
    if not raw and (update_fields is None or "username" in update_fields):
        instance.username = normalize_username(instance.username)
