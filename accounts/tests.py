import json

from django.contrib.auth import get_user_model
from django.test import TestCase


class AuthenticationApiTests(TestCase):
    def post_json(self, path, payload):
        return self.client.post(path, data=json.dumps(payload), content_type="application/json")

    def test_register_creates_user_and_session(self):
        response = self.post_json(
            "/api/auth/register/",
            {"username": "student", "email": "student@example.com", "password": "StrongPass123!"},
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["username"], "student")
        self.assertTrue(get_user_model().objects.filter(username="student").exists())
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 200)

    def test_duplicate_username_returns_field_error(self):
        get_user_model().objects.create_user(username="student", password="StrongPass123!")

        response = self.post_json(
            "/api/auth/register/",
            {"username": "student", "password": "AnotherStrong123!"},
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("username", response.json()["error"]["fields"])

    def test_login_and_logout(self):
        get_user_model().objects.create_user(username="student", password="StrongPass123!")

        login_response = self.post_json(
            "/api/auth/login/",
            {"username": "student", "password": "StrongPass123!"},
        )
        logout_response = self.post_json("/api/auth/logout/", {})

        self.assertEqual(login_response.status_code, 200)
        self.assertEqual(logout_response.status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 401)

    def test_invalid_credentials_are_rejected(self):
        response = self.post_json(
            "/api/auth/login/",
            {"username": "missing", "password": "wrong"},
        )

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["error"]["code"], "invalid_credentials")

    def test_csrf_endpoint_allows_protected_json_request(self):
        csrf_client = self.client_class(enforce_csrf_checks=True)
        token_response = csrf_client.get("/api/auth/csrf/")
        csrf_token = token_response.json()["data"]["csrf_token"]

        response = csrf_client.post(
            "/api/auth/register/",
            data=json.dumps(
                {"username": "csrf_user", "password": "StrongPass123!"}
            ),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf_token,
        )

        self.assertEqual(token_response.status_code, 200)
        self.assertIn("csrftoken", csrf_client.cookies)
        self.assertEqual(response.status_code, 201)

    def test_missing_csrf_token_returns_json_error(self):
        csrf_client = self.client_class(enforce_csrf_checks=True)

        response = csrf_client.post(
            "/api/auth/register/",
            data=json.dumps(
                {"username": "csrf_user", "password": "StrongPass123!"}
            ),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "csrf_failed")
