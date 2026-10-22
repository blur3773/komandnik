from django.contrib import admin
from django.urls import include, path
from django.views.generic import TemplateView
from common.health import health

urlpatterns = [
    path("health/", health, name="health"),
    path("", TemplateView.as_view(template_name="index.html"), name="frontend"),
    path("admin/", admin.site.urls),
    path("api/auth/", include("accounts.urls")),
    path("api/projects/", include("projects.urls")),
    path("api/", include("tasks.urls")),
]
