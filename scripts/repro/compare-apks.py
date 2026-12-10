#!/usr/bin/env python3
"""Compare two APKs apart from the META-INF signature files (MANIFEST.MF, *.SF, *.RSA,
*.DSA, *.EC): entry names, order, timestamps, sizes and SHA-256 of every other entry,
META-INF/services/ included. Exit 1 and list the differences when they differ, so a
reproducibility check can gate on it. Usage: compare-apks.py <a.apk> <b.apk>
"""
import hashlib
import sys
import zipfile


def is_signature_file(name):
    if not name.startswith("META-INF/"):
        return False
    base = name.rsplit("/", 1)[-1].upper()
    return base == "MANIFEST.MF" or base.endswith((".SF", ".RSA", ".DSA", ".EC"))


def entries(path):
    with zipfile.ZipFile(path) as zf:
        infos = zf.infolist()
        meta = [i for i in infos if is_signature_file(i.filename)]
        body = {}
        order = []
        for info in infos:
            if is_signature_file(info.filename):
                continue
            digest = hashlib.sha256(zf.read(info.filename)).hexdigest()
            body[info.filename] = (info.date_time, info.file_size, info.compress_type, digest)
            order.append(info.filename)
        return len(meta), order, body


def main():
    if len(sys.argv) != 3:
        print(__doc__.strip())
        return 2
    _, order_a, a = entries(sys.argv[1])
    _, order_b, b = entries(sys.argv[2])
    problems = []

    if order_a != order_b:
        problems.append(f"entry sets/order differ ({len(order_a)} vs {len(order_b)} entries)")
        for name in sorted(set(order_a) ^ set(order_b))[:10]:
            problems.append(f"  only in one: {name}")
        if set(order_a) == set(order_b):
            spots = [(i, x, y) for i, (x, y) in enumerate(zip(order_a, order_b)) if x != y]
            problems.append(f"  same entries, {len(spots)} order positions differ, first at {spots[0]}")

    for name in sorted(set(a) & set(b)):
        if a[name] != b[name]:
            ts_a, size_a, comp_a, hash_a = a[name]
            ts_b, size_b, comp_b, hash_b = b[name]
            fields = []
            if ts_a != ts_b:
                fields.append(f"timestamp {ts_a} != {ts_b}")
            if size_a != size_b:
                fields.append(f"size {size_a} != {size_b}")
            if comp_a != comp_b:
                fields.append(f"compression {comp_a} != {comp_b}")
            if hash_a != hash_b:
                fields.append("content differs")
            problems.append(f"{name}: {', '.join(fields)}")

    if problems:
        print(f"DIFFER: {sys.argv[1]} vs {sys.argv[2]}")
        for problem in problems[:30]:
            print(f"  {problem}")
        if len(problems) > 30:
            print(f"  ... and {len(problems) - 30} more differing entries")
        return 1
    print(f"MATCH apart from META-INF signature files: {len(order_a)} entries identical (names, order, timestamps, sizes, contents)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
