"""Create a private LAN leaf and an installable public CA. Never persist the CA key."""
from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization as enc
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
from pathlib import Path
from ipaddress import ip_address
from datetime import datetime, timezone, timedelta
import os
import subprocess
import json

settings = Path(os.getenv("PIXA_HOME", "Pixa")) / "Settings"
settings.mkdir(parents=True, exist_ok=True)
server, keyfile, public = [settings / n for n in ("server.crt", "server.key", "Pixa.cer")]
subprocess.run(["node", "addresses.mjs"], check=True)
ips = [ip_address(s) for s in json.loads((settings / "addresses.json").read_text())]
if not ips:
    raise SystemExit("No private IPv4 address found. Connect to Wi-Fi and try again.")
now = datetime.now(timezone.utc)
if all(p.exists() for p in (server, keyfile, public)):
    cert = x509.load_pem_x509_certificate(server.read_bytes())
    if set(ips).issubset(cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)) and cert.not_valid_after_utc > now + timedelta(days=1):
        print("Existing Pixa certificate valid until", cert.not_valid_after_utc)
        raise SystemExit(0)

def issue(name, days, ca=None, issuer=None):
    key = ec.generate_private_key(ec.SECP256R1())
    title = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    root = ca is None
    builder = (x509.CertificateBuilder().subject_name(title)
        .issuer_name(title if root else ca.subject).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(minutes=10))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.BasicConstraints(root, 0 if root else None), True)
        .add_extension(x509.KeyUsage(True, False, False, False, False, root, root, False, False), True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False))
    if not root:
        builder = (builder.add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip) for ip in ips]), False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer.public_key()), False))
    return builder.sign(issuer or key, hashes.SHA256()), key

ca, signing = issue("Project Pixa local " + now.strftime("%Y-%m-%d"), 366)
leaf, key = issue("Project Pixa", 360, ca, signing)
keyfile.write_bytes(key.private_bytes(enc.Encoding.PEM, enc.PrivateFormat.PKCS8, enc.NoEncryption()))
server.write_bytes(leaf.public_bytes(enc.Encoding.PEM))
public.write_bytes(ca.public_bytes(enc.Encoding.DER))
print("Transfer only", public, "to your iPad. SHA256", ca.fingerprint(hashes.SHA256()).hex())
