import unittest
from unittest.mock import patch

from discovery import bounds, match, parse, probe, run, security, DISCOVERY


class DiscoveryTests(unittest.TestCase):
    def test_bounds(self):
        bounds("192.168.3.0", "192.168.3.255")
        for a,b in (("192.168.3.0","192.168.4.0"), ("10.0.1.1","10.0.1.0"),
                    ("127.0.0.1","127.0.0.1"), ("203.0.113.1","203.0.113.2")):
            with self.assertRaises(ValueError):
                bounds(a,b)

    def test_probe_reply(self):
        parse(probe("uuid:test"))
        sample = f"""<Envelope xmlns:d="{DISCOVERY}">
            <RelatesTo>uuid:test</RelatesTo>
            <d:ProbeMatch><d:Types>n:NetworkVideoTransmitter</d:Types>
            <d:XAddrs>http://192.168.1.8:8080/onvif/device_service</d:XAddrs>
            </d:ProbeMatch></Envelope>""".encode()
        self.assertIsNone(match(sample,"192.168.1.8","uuid:different"))
        self.assertEqual(match(sample,"192.168.1.8","uuid:test"), {"ip":"192.168.1.8","port":8080})
        self.assertIsNone(match(sample.replace(b"NetworkVideoTransmitter",b"Printer"),"192.168.1.8","uuid:test"))

    @patch("discovery.call")
    def test_streams_and_origin(self, call):
        call.side_effect = [
            parse(b"<Envelope><Media><XAddr>http://10.1.1.8/onvif/media_service</XAddr></Media></Envelope>"),
            parse(b'<Envelope><Profiles token="one"/><Profiles token="two"/><Profiles token="three"/></Envelope>'),
            parse(b"<Envelope><Uri>rtsp://10.1.1.8:8554/live</Uri></Envelope>"),
            parse(b"<Envelope><Uri>rtsp://10.1.1.7/unrelated</Uri></Envelope>"),
            parse(b"<Envelope><Uri>rtsp://a:b@10.1.1.8/private</Uri></Envelope>")]
        self.assertEqual(run({"ip":"10.1.1.8","port":80}), {"streams":["rtsp://10.1.1.8:8554/live"],"rtspPort":8554})
        call.side_effect = [parse(b"<Envelope><Media><XAddr>http://10.1.1.9/onvif/media_service</XAddr></Media></Envelope>"), parse(b"<Envelope/>")]
        self.assertEqual(run({"ip":"10.1.1.8","port":80}), {"streams":[]})

    @patch("discovery.call",side_effect=PermissionError)
    def test_auth(self, call):
        self.assertEqual(run({"ip":"10.0.0.9","port":80}), {"auth":True})
        header=security("a&b","example-password")
        self.assertNotIn("example-password",header)
        self.assertEqual(parse(header.encode()).findtext(".//{*}Username"),"a&b")

    @patch("discovery.call")
    def test_device_protocol_port_is_not_the_management_port(self, call):
        call.side_effect = [PermissionError(), parse(b"""<Envelope>
          <NetworkProtocols><Name>HTTP</Name><Enabled>true</Enabled><Port>80</Port></NetworkProtocols>
          <NetworkProtocols><Name>RTSP</Name><Enabled>false</Enabled><Port>554</Port></NetworkProtocols>
          <NetworkProtocols><Name>RTSP</Name><Enabled>true</Enabled><Port>10554</Port></NetworkProtocols>
        </Envelope>""")]
        self.assertEqual(run({"ip":"10.1.1.8","port":8080}),{"auth":True,"rtspPort":10554})
        self.assertEqual(call.call_args.args[3], "GetNetworkProtocols")

    @patch("discovery.call")
    def test_main_stream_is_preferred_even_when_listed_last(self, call):
        call.side_effect = [
            parse(b"<Envelope/>"),
            parse(b"""<Envelope>
                <Profiles token="low"><VideoEncoderConfiguration><Resolution>
                <Width>640</Width><Height>360</Height></Resolution></VideoEncoderConfiguration></Profiles>
                <Profiles token="high"><VideoEncoderConfiguration><Resolution>
                <Width>3840</Width><Height>2160</Height></Resolution></VideoEncoderConfiguration></Profiles>
                </Envelope>"""),
            parse(b"<Envelope><Uri>rtsp://10.1.1.8:554/main</Uri></Envelope>"),
            parse(b"<Envelope><Uri>rtsp://10.1.1.8:554/sub</Uri></Envelope>")]
        result = run({"ip":"10.1.1.8","port":80})
        self.assertIn(">high<",call.call_args_list[2].args[4])
        self.assertEqual(result["streams"][0], "rtsp://10.1.1.8:554/main")
