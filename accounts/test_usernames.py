import json
from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction, connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase, override_settings


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class CanonicalLoginTests(TestCase):
    def post(self,path,payload):
        return self.client.post(path,json.dumps(payload),content_type="application/json")

    def test_register_rejects_case_spaces_and_unicode_equivalent_logins(self):
        for index, variants in enumerate([("Tester","tester"," TESTER "),("Пользователь","ПОЛЬЗОВАТЕЛЬ"," пользователь "),("Ｔｅｓｔ","test","TEST")]):
            with self.subTest(group=index):
                first=self.post("/api/auth/register/",{"username":variants[0],"password":"A-long-Unique-Password-837!"})
                self.assertEqual(first.status_code,201)
                for username in variants[1:]:
                    response=self.post("/api/auth/register/",{"username":username,"password":"Another-Unique-Password-891!"})
                    self.assertEqual(response.status_code,400)
                    self.assertIn("username",response.json()["error"]["fields"])
        self.assertEqual(get_user_model().objects.count(),3)

    def test_login_accepts_original_case_uppercase_and_spaces(self):
        user=get_user_model().objects.create_user(username="Пользователь",password="Secret-Pass-835!")
        self.assertEqual(user.username,"пользователь")
        for username in ("Пользователь","ПОЛЬЗОВАТЕЛЬ"," пользователь "):
            self.assertEqual(self.post("/api/auth/login/",{"username":username,"password":"Secret-Pass-835!"}).status_code,200)
        self.assertEqual(self.post("/api/auth/login/",{"username":"Пользователь","password":"wrong"}).status_code,401)

    def test_database_unique_login_applies_to_normalized_user_saves(self):
        User=get_user_model()
        User.objects.create_user(username="SameLogin")
        with self.assertRaises(IntegrityError),transaction.atomic():
            User.objects.create_user(username=" SAMELOGIN ")

    def test_registration_race_returns_validation_error_instead_of_server_error(self):
        User=get_user_model()
        User.objects.create_user(username="racing")
        # Another request can create the user after our initial availability check.
        with patch.object(User,"full_clean"), patch("django.db.models.query.QuerySet.exists",side_effect=[False,True]):
            response=self.post("/api/auth/register/",{"username":"RACING","password":"A-long-Unique-Password-837!"})
        self.assertEqual(response.status_code,400)
        self.assertIn("username",response.json()["error"]["fields"])
        self.assertEqual(User.objects.count(),1)


class NormalizeLoginMigrationTests(TransactionTestCase):
    def test_migration_preserves_accounts_and_resolves_legacy_case_collisions(self):
        executor=MigrationExecutor(connection)
        try:
            executor.migrate([("accounts",None)])
            apps=executor.loader.project_state([("auth","0012_alter_user_first_name_max_length")]).apps
            User=apps.get_model("auth","User")
            originals=[User.objects.create(username=name,password="unchanged") for name in ("Tester","tester","ТЕСТ","тест")]
            executor=MigrationExecutor(connection)
            executor.migrate([("accounts","0001_normalize_usernames")])
            User=executor.loader.project_state([("accounts","0001_normalize_usernames")]).apps.get_model("auth","User")
            users=list(User.objects.order_by("pk"))
            self.assertEqual([u.pk for u in users],[u.pk for u in originals])
            self.assertEqual(len({u.username for u in users}),4)
            self.assertEqual(users[0].username,"tester")
            self.assertEqual(users[2].username,"тест")
            self.assertTrue(all(u.password=="unchanged" for u in users))
        finally:
            executor=MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
