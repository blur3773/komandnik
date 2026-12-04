from django.urls import path

from . import views

urlpatterns = [
    path("projects/<int:project_id>/stats/", views.task_stats, name="task-stats"),
    path("projects/<int:project_id>/tasks/", views.task_collection, name="task-collection"),
    path("tasks/<int:task_id>/", views.task_item, name="task-item"),
    path("tasks/<int:task_id>/status/", views.task_status, name="task-status"),
]
