import unicodedata
from django.db import migrations


def normalize_existing_logins(apps, schema_editor):
    User = apps.get_model("auth", "User")
    users = User.objects.using(schema_editor.connection.alias)
    rows = list(users.order_by("pk").values_list("pk", "username"))
    normalize = lambda value: unicodedata.normalize("NFKC", value).strip().casefold()
    reserved = {normalize(name)[:150] for _, name in rows}
    used = set()
    changes = []
    for pk, original in rows:
        base = normalize(original)[:150] or f"user_{pk}"
        final = base
        attempt = 0
        if final in used:
            while True:
                attempt += 1
                suffix = f"_{pk}" if attempt == 1 else f"_{pk}_{attempt}"
                final = base[:150 - len(suffix)] + suffix
                if final not in used and final not in reserved:
                    break
        used.add(final)
        if final != original:
            changes.append((pk, final))
    # Free original spellings before assigning canonical names to avoid collisions.
    occupied = {name for _, name in rows} | used
    for pk, _ in changes:
        temporary = f"__login_migration_{pk}__"
        while temporary in occupied:
            temporary += "_"
        occupied.add(temporary)
        users.filter(pk=pk).update(username=temporary)
    for pk, final in changes:
        users.filter(pk=pk).update(username=final)


class Migration(migrations.Migration):
    dependencies = [("auth", "0012_alter_user_first_name_max_length")]
    operations = [migrations.RunPython(normalize_existing_logins, migrations.RunPython.noop)]
