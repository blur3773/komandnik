from django.conf import settings
from django.core.exceptions import NON_FIELD_ERRORS, ValidationError
from django.db import models
from django.utils import timezone

from projects.models import Membership, Project


class Task(models.Model):
    DUPLICATE_TITLE_MESSAGE = "Задача с таким названием уже существует в этом проекте. Уточните название."

    class Status(models.TextChoices):
        TODO = "todo", "К выполнению"
        IN_PROGRESS = "in_progress", "В работе"
        DONE = "done", "Готово"

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="tasks")
    title = models.CharField(max_length=200)
    title_key = models.CharField(max_length=600, editable=False, blank=True)
    description = models.TextField(blank=True)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="assigned_tasks",
        null=True,
        blank=True,
    )
    due_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.TODO)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["project", "title_key"],
                name="unique_task_title_per_project",
                violation_error_code="duplicate_task_title",
                violation_error_message="Задача с таким названием уже существует в этом проекте. Уточните название.",
            ),
        ]
        indexes = [
            models.Index(fields=["project", "status"]),
            models.Index(fields=["project", "assignee"]),
            models.Index(fields=["project", "due_date"]),
        ]

    @property
    def is_overdue(self):
        return bool(
            self.due_date
            and self.due_date < timezone.localdate()
            and self.status != self.Status.DONE
        )

    @staticmethod
    def normalize_title(title):
        return title.strip().casefold()

    def clean(self):
        self.title = self.title.strip()
        self.title_key = self.normalize_title(self.title)
        if self.assignee_id and self.project_id:
            is_member = Membership.objects.filter(
                project_id=self.project_id,
                user_id=self.assignee_id,
            ).exists()
            if not is_member:
                raise ValidationError({"assignee": "Исполнитель должен состоять в проекте."})

    def validate_constraints(self, exclude=None):
        try:
            super().validate_constraints(exclude=exclude)
        except ValidationError as exc:
            errors = exc.error_dict
            general = errors.get(NON_FIELD_ERRORS, [])
            duplicates = [e for e in general if e.code == "duplicate_task_title"]
            if duplicates:
                errors["title"] = errors.get("title", []) + duplicates
                remaining = [e for e in general if e.code != "duplicate_task_title"]
                if remaining:
                    errors[NON_FIELD_ERRORS] = remaining
                else:
                    errors.pop(NON_FIELD_ERRORS, None)
            raise ValidationError(errors) from exc

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")
        if update_fields is None or "title" in update_fields:
            self.title = self.title.strip()
            self.title_key = self.normalize_title(self.title)
            if update_fields is not None:
                kwargs["update_fields"] = set(update_fields) | {"title_key"}
        super().save(*args, **kwargs)

    def __str__(self):
        return self.title
