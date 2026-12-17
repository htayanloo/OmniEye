import unittest
from server_metrics import cpu_ticks, utilization, addresses, memory


class ServerMetrics(unittest.TestCase):
    def test_cpu_uses_deltas_and_excludes_guest_and_iowait(self):
        before = cpu_ticks("cpu  10 0 0 10 0 0 0 0 5 0")
        after = cpu_ticks("cpu  15 0 0 22 3 0 0 0 15 0")
        self.assertEqual(utilization(before, after), 25)
        self.assertIsNone(utilization(before, before))
        self.assertIsNone(cpu_ticks(""))

    def test_ram_uses_available_and_returns_bytes(self):
        self.assertEqual(memory("MemTotal: 20 kB\nMemFree: 1 kB\nMemAvailable: 4 kB"),
                         {"used": 16384, "total": 20480})
        self.assertIsNone(memory("MemTotal: 60 kB"))

    def test_server_addresses(self):
        self.assertEqual(addresses("127.0.0.1 192.168.10.5 192.168.10.5 localhost ::1"),
                         ["192.168.10.5"])
