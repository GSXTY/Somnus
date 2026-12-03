import tempfile
import unittest
from fastapi.testclient import TestClient

from server.app import create_app


class DashboardTests(unittest.TestCase):
    def test_dashboard_sources_are_independent_of_recordings(self):
        with tempfile.TemporaryDirectory() as folder, TestClient(create_app(data_dir=folder)) as client:
            for route, marker in (('/legacy-overview', 'dashboard.css'), ('/dashboard.js', '/api/dashboard'),
                                  ('/dashboard.css', '.sidebar'), ('/ui/bootstrap.min.css', 'Bootstrap')):
                response = client.get(route)
                self.assertEqual(response.status_code, 200, route)
                self.assertIn(marker, response.text, route)
            population = client.get('/api/dashboard').json()
            self.assertEqual(population['source']['mode'], 'unconfigured')
            self.assertIsNone(population['metrics']['total_users'])
            demo = client.get('/api/dashboard?source=demo').json()
            self.assertEqual(demo['source']['mode'], 'demo')
            self.assertFalse(demo['source']['connected'])
            self.assertGreater(demo['metrics']['total_users'], 0)
            self.assertNotIn('files', demo)
            self.assertEqual(client.get('/api/recording-overview').status_code, 404)


if __name__ == '__main__':
    unittest.main()
