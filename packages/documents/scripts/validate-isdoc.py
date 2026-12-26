# /// script
# requires-python = ">=3.9"
# dependencies = ["elementpath==4.8.0"]
# ///
"""Check synthetic ISDOC samples against the published 6.0.2 rules."""

import os
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from xml.etree import ElementTree

from elementpath import Selector


def download(path):
    with urlopen("https://isdoc.cz/6.0.2/" + path, timeout=20) as response:
        return response.read()


def assertions():
    schema = ElementTree.fromstring(download("sch/isdoc-6.0.2.sch"))
    ns = {n.attrib["prefix"]: n.attrib["uri"] for n in schema.findall("{*}ns")}
    for rule in schema.findall(".//{*}rule"):
        context = rule.attrib["context"]
        for check in rule.findall("{*}assert"):
            # Repair two typos in the published XPath 2.0 expressions in memory.
            test = check.attrib["test"].replace(" satisfied ", " satisfies ")
            test = test.replace("isdoc:Quantity) satisfies", "isdoc:Quantity satisfies")
            yield Selector(f"/{context}[not({test})]", namespaces=ns)


with TemporaryDirectory() as output:
    run(
        ["node", "node_modules/vitest/vitest.mjs", "run", "tests/isdoc.test.ts", "--maxWorkers=1"],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "ISDOC_TEST_SAMPLES": output},
        check=True,
    )
    xsd = Path(output, "isdoc-invoice-6.0.2.xsd")
    xsd.write_bytes(download("xsd/" + xsd.name))
    checks = list(assertions())
    if len(checks) != 50:
        raise SystemExit("Unexpected Schematron file. Check the published ISDOC 6.0.2 rules.")
    for name in ("invoice", "original", "credit", "cancellation", "discount"):
        sample = Path(output, name + ".isdoc")
        run(["xmllint", "--nonet", "--noout", "--schema", xsd, sample], check=True)
        document = ElementTree.parse(sample)
        for check in checks:
            if check.select(document):
                raise SystemExit(f"{sample.name} failed Schematron: {check.path}")
        if name == "credit":
            # The XSD makes the header collection optional. Prove the type 2
            # Schematron rule catches an omitted reference in the same sample.
            document.getroot().remove(document.find("{*}OriginalDocumentReferences"))
            if not any(check.select(document) for check in checks):
                raise SystemExit("Schematron accepted an unlinked credit note.")
        print(f"{sample.name} passed XSD and all applicable Schematron assertions")
