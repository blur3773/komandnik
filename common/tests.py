from unittest.mock import patch
from django.test import SimpleTestCase, TestCase
from django.db import OperationalError


class HealthTests(TestCase):
    def test_readiness_checks_database(self):
        response = self.client.get('/health/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'status': 'ok'})

    def test_failure_does_not_disclose_internal_details(self):
        with patch('common.health.connection.cursor', side_effect=OperationalError('secret-db-host')):
            response = self.client.get('/health/')
        self.assertEqual(response.status_code, 503)
        self.assertNotIn(b'secret-db-host', response.content)
