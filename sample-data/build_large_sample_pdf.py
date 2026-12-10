"""Build large placement reports for testing big-PDF ingestion.

Produces two files:
  large-placement-report.pdf            a report over 15 MB with selectable text
  large-placement-report-compressed.pdf the same text, images downsampled like an
                                        online "compress PDF" tool would do

Usage: python build_large_sample_pdf.py [output_dir]
"""

from __future__ import annotations

import io
import os
import random
import sys
from pathlib import Path

from PIL import Image
from reportlab.lib.colors import Color, white
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import Image as PdfImage
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

NAVY = Color(0.08, 0.16, 0.28)
TEAL = Color(0.12, 0.42, 0.48)
INK = Color(0.12, 0.13, 0.15)

FIRST = [
    "Hassan", "Priya", "Arjun", "Sana", "Rahul", "Meera", "Vikram", "Ananya", "Karthik",
    "Nadia", "Imran", "Divya", "Rohit", "Sneha", "Aditya", "Fatima", "Manish", "Lakshmi",
    "Yusuf", "Tanvi", "Nikhil", "Ayesha", "Siddharth", "Kavya", "Omar", "Ritika", "Aravind",
    "Shreya", "Devansh", "Pooja", "Sameer", "Ishita", "Vivek", "Nandini", "Farhan", "Aisha",
    "Kunal", "Swati", "Harish", "Zoya",
]
LAST = [
    "Ali", "Nair", "Mehta", "Qureshi", "Sharma", "Iyer", "Shah", "Rao", "Patel", "Khan",
    "Reddy", "Bose", "Joshi", "Menon", "Gupta", "Verma", "Kulkarni", "Das", "Malhotra",
    "Chandra", "Fernandes", "Sethi", "Bhat", "Ahmed", "Pillai", "Yadav", "Mishra", "Kapoor",
]
DEPARTMENTS = [
    ("Computer Science", "CS"),
    ("Electronics and Communication", "EC"),
    ("Information Technology", "IT"),
    ("Mechanical Engineering", "ME"),
    ("Civil Engineering", "CE"),
    ("Electrical Engineering", "EE"),
]
COURSES = [
    ("Data Structures", "CS101"),
    ("Machine Learning", "ML401"),
    ("Full Stack Development", "CS310"),
    ("Embedded Systems", "EE210"),
    ("Database Systems", "CS205"),
    ("Operating Systems", "CS220"),
    ("Thermodynamics", "ME150"),
    ("Structural Analysis", "CE240"),
    ("Digital Signal Processing", "EC330"),
    ("Computer Networks", "CS330"),
]
SKILLS = [
    "Python", "machine learning", "algorithms", "JavaScript", "React", "embedded C",
    "SQL", "cloud computing", "data structures", "Docker", "Kubernetes", "TensorFlow",
    "system design", "MATLAB", "Verilog", "AutoCAD", "NLP", "deep learning",
]
COMPANIES = [
    "Google", "Microsoft", "Razorpay", "Texas Instruments", "Infosys", "TCS", "Wipro",
    "Amazon", "Adobe", "Zoho", "Freshworks", "Nvidia", "Qualcomm", "Bosch", "Deloitte",
    "Accenture", "Cognizant", "Paytm", "Flipkart", "Siemens",
]
ROLES = [
    "Software Engineer", "Machine Learning Engineer", "Backend Engineer",
    "Firmware Engineer", "Data Analyst", "QA Engineer", "Cloud Engineer",
    "Embedded Developer", "Site Engineer", "Design Engineer",
]
FACULTY = [
    "Dr. Ananya Rao", "Prof. Vikram Shah", "Dr. Meera Iyer", "Prof. Rakesh Menon",
    "Dr. Sunita Bose", "Prof. Arvind Kulkarni", "Dr. Leila Fernandes", "Prof. Naveen Bhat",
]
PROJECTS = [
    "Campus Knowledge Graph", "Placement Portal", "Smart Attendance System",
    "Autonomous Drone", "Fraud Detection Engine", "Library Recommendation Service",
    "Bridge Health Monitor", "Solar Microgrid",
]


def make_noise_jpeg(size: int, quality: int) -> bytes:
    """High-entropy image so the PDF grows past the 15 MB the old uploader allowed."""
    image = Image.frombytes("RGB", (size, size), os.urandom(size * size * 3))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    return buffer.getvalue()


def styles() -> dict[str, ParagraphStyle]:
    return {
        "title": ParagraphStyle("t", fontName="Times-Bold", fontSize=20, leading=24, textColor=NAVY, spaceAfter=8),
        "subtitle": ParagraphStyle("s", fontName="Times-Italic", fontSize=10.5, leading=14, textColor=TEAL, spaceAfter=12),
        "h1": ParagraphStyle("h1", fontName="Times-Bold", fontSize=12, leading=15, textColor=NAVY, spaceBefore=6, spaceAfter=4),
        "body": ParagraphStyle("b", fontName="Times-Roman", fontSize=9.5, leading=12.5, textColor=INK, spaceAfter=6),
    }


def build(out: Path, pages: int, image_quality: int, image_size: int) -> None:
    rng = random.Random(2026)
    st = styles()
    doc = SimpleDocTemplate(
        str(out),
        pagesize=letter,
        leftMargin=0.7 * inch,
        rightMargin=0.7 * inch,
        topMargin=0.7 * inch,
        bottomMargin=0.6 * inch,
        title="Northbridge Institute of Technology Placement Report 2025-26",
        author="Graph Mentor large sample",
    )

    story = [
        Paragraph("Campus Placement Report 2025-26", st["title"]),
        Paragraph(
            "Northbridge Institute of Technology. Departments, faculty, courses, students, "
            "skills, projects, companies, and offers for the 2025-26 campus drive.",
            st["subtitle"],
        ),
    ]

    # Full-page images; they carry no text but push the file over 15 MB.
    for slot in range(3):
        data = make_noise_jpeg(image_size, image_quality)
        story.append(Paragraph(f"Scanned appendix {slot + 1}: original placement notice board photograph.", st["body"]))
        story.append(Spacer(1, 6))
        story.append(PdfImage(io.BytesIO(data), width=6.2 * inch, height=6.2 * inch))
        story.append(Paragraph("End of appendix.", st["body"]))

    for page in range(pages):
        story.append(Paragraph(f"{page + 1}. Placement record batch {page + 1}", st["h1"]))
        for _ in range(4):
            name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
            dept, code = rng.choice(DEPARTMENTS)
            course, course_code = rng.choice(COURSES)
            faculty = rng.choice(FACULTY)
            skills = ", ".join(rng.sample(SKILLS, 3))
            company = rng.choice(COMPANIES)
            role = rng.choice(ROLES)
            project = rng.choice(PROJECTS)
            cgpa = round(rng.uniform(6.2, 9.9), 2)
            package = round(rng.uniform(4.0, 32.0), 1)
            roll = f"{code}{rng.randrange(1000, 9999)}"
            story.append(
                Paragraph(
                    f"{name} (roll {roll}) is a final-year student in the Department of {dept} "
                    f"at Northbridge Institute of Technology with a CGPA of {cgpa}. {name} is "
                    f"enrolled in {course} ({course_code}), taught by {faculty}. {name} has the "
                    f"skills {skills}. {name} worked on the {project} project. {name} received a "
                    f"placement offer from {company} for the role of {role} in the 2025-26 campus "
                    f"drive, with a package of {package} LPA.",
                    st["body"],
                )
            )
        hired = ", ".join(rng.sample(COMPANIES, 3))
        story.append(
            Paragraph(
                f"Batch summary {page + 1}: the Training and Placement Cell coordinated recruitment "
                f"with {hired}. Faculty {rng.choice(FACULTY)} verified the records for this batch.",
                st["body"],
            )
        )

    doc.build(story)


def main() -> None:
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
    pages = int(sys.argv[2]) if len(sys.argv) > 2 else 140
    # Big runs also get big images, so the file lands over 15 MB.
    big = pages > 60
    out_dir.mkdir(parents=True, exist_ok=True)

    large = out_dir / "large-placement-report.pdf"
    compressed = out_dir / "large-placement-report-compressed.pdf"

    build(large, pages=pages, image_quality=90 if big else 80, image_size=3000 if big else 1400)
    build(compressed, pages=pages, image_quality=25, image_size=900)

    for path in (large, compressed):
        print(f"{path}  {path.stat().st_size / (1024 * 1024):.1f} MB")


if __name__ == "__main__":
    main()
