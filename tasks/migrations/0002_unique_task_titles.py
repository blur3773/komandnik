from django.db import migrations, models


def fill_title_keys(apps, schema_editor):
    Task = apps.get_model("tasks", "Task")
    tasks = Task.objects.using(schema_editor.connection.alias)
    current_project = None
    seen = set()
    reserved = set()
    for task in tasks.order_by("project_id", "id").iterator():
        if task.project_id != current_project:
            current_project = task.project_id
            seen = set()
            reserved = {
                title.strip().casefold()
                for title in tasks.filter(project_id=current_project).values_list("title", flat=True)
            }
        original = task.title.strip()
        title = original
        key = title.casefold()
        attempt = 0
        if key in seen:
            while True:
                attempt += 1
                suffix = f" (№{task.pk})" if attempt == 1 else f" (№{task.pk}-{attempt})"
                title = original[:200 - len(suffix)] + suffix
                key = title.casefold()
                if key not in reserved:
                    break
        seen.add(key)
        reserved.add(key)
        tasks.filter(pk=task.pk).update(title=title, title_key=key)


class Migration(migrations.Migration):
    dependencies = [("tasks", "0001_initial")]

    operations = [
        migrations.AddField(
            model_name="task",
            name="title_key",
            field=models.CharField(blank=True, default="", editable=False, max_length=600),
            preserve_default=False,
        ),
        migrations.RunPython(fill_title_keys, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="task",
            constraint=models.UniqueConstraint(
                fields=("project", "title_key"),
                name="unique_task_title_per_project",
                violation_error_code="duplicate_task_title",
                violation_error_message="Задача с таким названием уже существует в этом проекте. Уточните название.",
            ),
        ),
    ]
