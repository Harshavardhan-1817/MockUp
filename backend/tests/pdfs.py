"""Small PDFs made in code, so the repository needs no binary files."""

import io
import zlib

from pypdf import PdfReader, PdfWriter

HELVETICA = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"


def _file(objects: list) -> bytes:
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    table = b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"xref\n0 %d\n0000000000 65535 f \n%strailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1, table, len(objects) + 1, len(out))


def _stream(data: bytes, extra: bytes = b"") -> bytes:
    return b"<< /Length %d %s>>\nstream\n%s\nendstream" % (len(data), extra, data)


def from_contents(contents: list, font: bytes = HELVETICA, more: list = (), extra: bytes = b"") -> bytes:
    """One page per content stream. `more` are extra objects, numbered from 4."""
    first = 4 + len(more)
    kids = b" ".join(b"%d 0 R" % (first + 2 * i) for i in range(len(contents)))
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [%s] /Count %d >>" % (kids, len(contents)), font, *more]
    for i, content in enumerate(contents):
        objects.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> "
                       b"/Contents %d 0 R >>" % (first + 2 * i + 1))
        objects.append(_stream(content, extra))
    return _file(objects)


def _column(lines: list, x: int, y: int) -> bytes:
    out = b"BT /F1 11 Tf 14 TL %d %d Td\n" % (x, y)
    for line in lines:
        text = line.encode("cp1252").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
        out += b"(%s) Tj T*\n" % text
    return out + b"ET\n"


def pdf(*pages: str) -> bytes:
    return from_contents([_column(page.split("\n"), 50, 800) for page in pages])


def two_columns(left: str, right: str) -> bytes:
    return from_contents([_column(left.split("\n"), 40, 800) + _column(right.split("\n"), 320, 800)])


def unicode_pdf(text: str) -> bytes:
    """Text in any script, with the table that says which letter each code is, as Word writes it."""
    letters = sorted(set(text) - {"\n"})
    table = "\n".join(f"<{i:04X}> <{c.encode('utf-16-be').hex()}>" for i, c in enumerate(letters, 1))
    cmap = (f"/CIDInit /ProcSet findresource begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange\n"
            f"{len(letters)} beginbfchar\n{table}\nendbfchar endcmap end").encode()
    codes = {c: f"{i:04X}" for i, c in enumerate(letters, 1)}
    lines = "".join(f"<{''.join(codes[c] for c in line)}> Tj T*\n" for line in text.split("\n"))
    return from_contents(
        [b"BT /F1 11 Tf 14 TL 50 800 Td\n" + lines.encode() + b"ET"],
        font=b"<< /Type /Font /Subtype /Type0 /BaseFont /Mangal /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>",
        more=[b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Mangal /DW 600 /CIDSystemInfo "
              b"<< /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>", _stream(cmap)])


def locked(data: bytes, password: str) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    writer.encrypt(user_password=password, owner_password="owner", algorithm="RC4-128")
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def bomb(megabytes: int) -> bytes:
    """A small file whose page grows to this size when it is unpacked."""
    return from_contents([zlib.compress(b"(a) Tj " * (megabytes * 150_000), 9)], extra=b"/Filter /FlateDecode ")


def endless(operations: int) -> bytes:
    """A page that is slow to read: very many separate pieces of text."""
    return from_contents([zlib.compress(b"BT /F1 9 Tf\n" + b"1 0 0 1 5 5 Tm (ab) Tj\n" * operations + b"ET", 9)],
                         extra=b"/Filter /FlateDecode ")
