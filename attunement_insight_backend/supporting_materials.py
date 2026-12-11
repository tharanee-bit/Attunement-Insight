from dataclasses import dataclass
from io import BytesIO
import hashlib
import mimetypes
from pathlib import Path
import re
from typing import Any

from fastapi import HTTPException


SUPPORTING_MATERIAL_MAX_FILES = 10
SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024
SUPPORTING_MATERIAL_MAX_TOTAL_BYTES = 50 * 1024 * 1024
SUPPORTING_TEXT_EXTENSIONS = {"txt", "md", "csv", "json"}
SUPPORTING_DOCX_EXTENSIONS = {"docx"}
SUPPORTING_SLIDES_EXTENSIONS = {"pptx"}
SUPPORTING_SPREADSHEET_EXTENSIONS = {"xlsx", "xlsm"}
SUPPORTING_PDF_EXTENSIONS = {"pdf"}
SUPPORTING_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "gif"}
SUPPORTING_AUDIO_EXTENSIONS = {"mp3", "m4a", "wav", "mpga"}
SUPPORTING_VIDEO_EXTENSIONS = {"mp4", "mpeg", "webm"}
SOURCE_BRIEF_CHAR_LIMIT = 900
SOURCE_EXCERPT_CHAR_LIMIT = 360


@dataclass(frozen=True)
class UploadedSupportingMaterial:
    file_name: str
    content_type: str
    file_size: int
    file_bytes: bytes
    source_kind: str
    intake_status: str


def get_supporting_file_extension(file_name: str) -> str:
    return Path(str(file_name or "")).suffix.lower().lstrip(".")


def guess_supporting_content_type(file_name: str, fallback: str = "application/octet-stream") -> str:
    guessed_type, _ = mimetypes.guess_type(file_name or "")
    return guessed_type or fallback


def detect_supporting_material_kind(file_name: str, content_type: str = "") -> tuple[str, str]:
    extension = get_supporting_file_extension(file_name)
    normalized_content_type = str(content_type or "").strip().lower()

    if (
        extension in SUPPORTING_TEXT_EXTENSIONS
        or normalized_content_type.startswith("text/")
        or normalized_content_type in {"application/json", "text/csv"}
    ):
        return "text", "Ready"
    if extension in SUPPORTING_DOCX_EXTENSIONS:
        return "docx", "Will be summarized"
    if extension in SUPPORTING_SLIDES_EXTENSIONS:
        return "slides", "Will be summarized"
    if extension in SUPPORTING_SPREADSHEET_EXTENSIONS:
        return "spreadsheet", "Will be summarized"
    if extension in SUPPORTING_PDF_EXTENSIONS:
        return "pdf", "Will be summarized"
    if extension in SUPPORTING_IMAGE_EXTENSIONS:
        return "image", "Will be summarized"
    if extension in SUPPORTING_AUDIO_EXTENSIONS:
        return "audio", "Will be transcribed"
    if extension in SUPPORTING_VIDEO_EXTENSIONS:
        return "video", "Will be transcribed"
    return "unsupported", "Unsupported"


def truncate_text(value: Any, limit: int) -> str:
    normalized_value = str(value or "").strip()
    if len(normalized_value) <= limit:
        return normalized_value
    return normalized_value[: max(limit - 3, 0)].rstrip() + "..."


def normalize_supporting_text(text: Any) -> str:
    lines = [re.sub(r"\s+", " ", str(line or "").strip()) for line in str(text or "").splitlines()]
    return "\n".join(line for line in lines if line)


def build_local_source_brief(extracted_text: Any) -> tuple[str, str]:
    normalized_text = normalize_supporting_text(extracted_text)
    if not normalized_text:
        return "", ""

    lines = [line for line in normalized_text.splitlines() if line]
    excerpt = truncate_text(" | ".join(lines[:4]) or normalized_text, SOURCE_EXCERPT_CHAR_LIMIT)
    sentences = re.split(r"(?<=[.!?])\s+", " ".join(lines))
    sentence_candidates = [sentence.strip() for sentence in sentences if sentence.strip()]
    brief = " ".join(sentence_candidates[:4]) if sentence_candidates else normalized_text
    brief = truncate_text(brief, SOURCE_BRIEF_CHAR_LIMIT)
    return brief, excerpt


def build_source_material_id(file_name: str, file_bytes: bytes) -> str:
    digest = hashlib.sha256()
    digest.update(str(file_name or "").encode("utf-8", errors="ignore"))
    digest.update(file_bytes)
    return digest.hexdigest()[:16]


def extract_text_from_docx(file_bytes: bytes) -> str:
    try:
        from docx import Document
    except ImportError:
        raise HTTPException(status_code=500, detail="DOCX supporting material processing is not available.")

    document = Document(BytesIO(file_bytes))
    chunks: list[str] = []
    chunks.extend(paragraph.text.strip() for paragraph in document.paragraphs if paragraph.text.strip())
    for table in document.tables:
        for row in table.rows:
            row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
            if row_text:
                chunks.append(row_text)
    return "\n".join(chunks)


def extract_text_from_pptx(file_bytes: bytes) -> str:
    try:
        from pptx import Presentation
    except ImportError:
        raise HTTPException(status_code=500, detail="PPTX supporting material processing is not available.")

    presentation = Presentation(BytesIO(file_bytes))
    chunks: list[str] = []
    for slide_index, slide in enumerate(presentation.slides, start=1):
        slide_chunks: list[str] = []
        for shape in slide.shapes:
            text_value = getattr(shape, "text", "")
            if str(text_value or "").strip():
                slide_chunks.append(str(text_value).strip())
        if slide_chunks:
            chunks.append(f"Slide {slide_index}: " + " | ".join(slide_chunks))
    return "\n".join(chunks)


def extract_text_from_spreadsheet(file_bytes: bytes) -> str:
    try:
        from openpyxl import load_workbook
    except ImportError:
        raise HTTPException(status_code=500, detail="Spreadsheet supporting material processing is not available.")

    workbook = load_workbook(filename=BytesIO(file_bytes), read_only=True, data_only=True)
    chunks: list[str] = []
    for worksheet in workbook.worksheets[:4]:
        chunks.append(f"Sheet: {worksheet.title}")
        row_count = 0
        for row in worksheet.iter_rows(values_only=True):
            rendered_cells = [str(cell).strip() for cell in row[:8] if str(cell or "").strip()]
            if not rendered_cells:
                continue
            chunks.append(" | ".join(rendered_cells))
            row_count += 1
            if row_count >= 20:
                break
    return "\n".join(chunks)


def decode_text_supporting_material(file_name: str, file_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            return file_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise HTTPException(status_code=400, detail=f"Could not decode supporting file '{file_name}' as text.")
