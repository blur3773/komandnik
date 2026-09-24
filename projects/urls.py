from django.urls import path

from . import views

urlpatterns = [
    path("", views.project_collection, name="project-collection"),
    path("<int:project_id>/", views.project_item, name="project-item"),
    path("<int:project_id>/members/", views.member_collection, name="member-collection"),
    path(
        "<int:project_id>/members/<int:user_id>/",
        views.member_item,
        name="member-item",
    ),
]
