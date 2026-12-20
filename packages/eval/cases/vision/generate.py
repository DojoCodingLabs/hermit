#!/usr/bin/env python3
"""
Deterministic generator for the 30 made-up images in packages/eval/cases/vision/ (#308, ASM-27).
All names, businesses, addresses, numbers, and .example emails are synthetic.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent


def load_font(size: int, bold: bool = False, mono: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = []
    if mono:
        candidates = [
            "C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf",
            "C:/Windows/Fonts/courbd.ttf" if bold else "C:/Windows/Fonts/cour.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
            "/System/Library/Fonts/Menlo.ttc",
        ]
    else:
        candidates = [
            "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
            "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
        ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def draw_receipt(filename: str, shop: str, subtitle: str, meta: list[str], items: list[tuple[str, str]], totals: list[tuple[str, str, bool]], footer: list[str]) -> None:
    w, h = 520, 620
    img = Image.new("RGB", (w, h), (235, 232, 224))
    d = ImageDraw.Draw(img)
    # Paper card
    d.rounded_rectangle([32, 20, w - 32, h - 20], radius=6, fill=(252, 251, 247), outline=(200, 196, 186), width=2)
    f_title = load_font(24, bold=True, mono=True)
    f_sub = load_font(15, bold=False, mono=True)
    f_body = load_font(17, bold=False, mono=True)
    f_bold = load_font(19, bold=True, mono=True)

    y = 44
    d.text((w // 2, y), shop, fill=(25, 25, 25), font=f_title, anchor="mt")
    y += 34
    d.text((w // 2, y), subtitle, fill=(85, 85, 85), font=f_sub, anchor="mt")
    y += 30
    d.line([(56, y), (w - 56, y)], fill=(150, 150, 150), width=1)
    y += 14
    for m in meta:
        d.text((58, y), m, fill=(60, 60, 60), font=f_sub)
        y += 22
    y += 6
    d.line([(56, y), (w - 56, y)], fill=(150, 150, 150), width=1)
    y += 16
    for left, right in items:
        d.text((58, y), left, fill=(30, 30, 30), font=f_body)
        d.text((w - 58, y), right, fill=(30, 30, 30), font=f_body, anchor="ra")
        y += 30
    y += 8
    d.line([(56, y), (w - 56, y)], fill=(120, 120, 120), width=2)
    y += 16
    for left, right, is_bold in totals:
        font = f_bold if is_bold else f_body
        color = (15, 15, 15) if is_bold else (55, 55, 55)
        d.text((58, y), left, fill=color, font=font)
        d.text((w - 58, y), right, fill=color, font=font, anchor="ra")
        y += 32 if is_bold else 26
    y += 16
    d.line([(56, y), (w - 56, y)], fill=(170, 170, 170), width=1)
    y += 16
    for line in footer:
        d.text((w // 2, y), line, fill=(75, 75, 75), font=f_sub, anchor="mt")
        y += 24
    img.save(OUT / filename, "PNG", optimize=True)


def draw_document(filename: str, banner: str, title: str, fields: list[tuple[str, str]], note: str, accent: tuple[int, int, int]) -> None:
    w, h = 600, 500
    img = Image.new("RGB", (w, h), (242, 245, 248))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([24, 24, w - 24, h - 24], radius=10, fill=(255, 255, 255), outline=(195, 205, 215), width=2)
    d.rounded_rectangle([24, 24, w - 24, 112], radius=10, fill=accent)
    d.rectangle([24, 90, w - 24, 112], fill=accent)

    f_banner = load_font(16, bold=True)
    f_title = load_font(26, bold=True)
    f_label = load_font(16, bold=True)
    f_val = load_font(19, bold=False)
    f_note = load_font(15, bold=False)

    d.text((48, 40), banner, fill=(225, 238, 250), font=f_banner)
    d.text((48, 66), title, fill=(255, 255, 255), font=f_title)

    y = 136
    for label, val in fields:
        d.text((48, y), label, fill=(90, 102, 115), font=f_label)
        d.text((230, y - 2), val, fill=(20, 26, 33), font=f_val)
        y += 42
        d.line([(48, y - 10), (w - 48, y - 10)], fill=(232, 236, 240), width=1)

    d.rounded_rectangle([48, h - 92, w - 48, h - 42], radius=6, fill=(246, 248, 250), outline=(215, 222, 230), width=1)
    d.text((62, h - 75), note, fill=(65, 75, 85), font=f_note)
    img.save(OUT / filename, "PNG", optimize=True)


def draw_sign(filename: str, header: str, lines: list[tuple[str, bool]], bg: tuple[int, int, int], header_bg: tuple[int, int, int], fg: tuple[int, int, int], border: tuple[int, int, int]) -> None:
    w, h = 600, 440
    img = Image.new("RGB", (w, h), (218, 222, 226))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([24, 24, w - 24, h - 24], radius=16, fill=bg, outline=border, width=5)
    d.rounded_rectangle([38, 38, w - 38, 120], radius=10, fill=header_bg)

    f_head = load_font(28, bold=True)
    f_big = load_font(25, bold=True)
    f_reg = load_font(21, bold=False)

    d.text((w // 2, 79), header, fill=(255, 255, 255), font=f_head, anchor="mm")
    y = 152
    for text, strong in lines:
        d.text((w // 2, y), text, fill=fg, font=f_big if strong else f_reg, anchor="mt")
        y += 52 if strong else 44
    img.save(OUT / filename, "PNG", optimize=True)


def draw_chat_screenshot(filename: str, title: str, messages: list[tuple[str, str, str, bool]]) -> None:
    w, h = 540, 520
    img = Image.new("RGB", (w, h), (234, 239, 243))
    d = ImageDraw.Draw(img)
    # Top app bar
    d.rectangle([0, 0, w, 74], fill=(22, 68, 92))
    f_bar = load_font(23, bold=True)
    f_sender = load_font(15, bold=True)
    f_msg = load_font(18, bold=False)
    f_time = load_font(13, bold=False)
    d.text((24, 37), title, fill=(255, 255, 255), font=f_bar, anchor="lm")

    y = 100
    for sender, text, ts, is_right in messages:
        # Wrap manually on \n
        lines = text.split("\n")
        box_h = 34 + len(lines) * 26 + 22
        x0 = 96 if is_right else 24
        x1 = w - 24 if is_right else w - 84
        fill = (217, 244, 224) if is_right else (255, 255, 255)
        d.rounded_rectangle([x0, y, x1, y + box_h], radius=14, fill=fill, outline=(202, 210, 216), width=1)
        d.text((x0 + 16, y + 10), sender, fill=(26, 94, 118), font=f_sender)
        ty = y + 34
        for line in lines:
            d.text((x0 + 16, ty), line, fill=(25, 30, 35), font=f_msg)
            ty += 26
        d.text((x1 - 14, y + box_h - 18), ts, fill=(110, 120, 128), font=f_time, anchor="ra")
        y += box_h + 24
    img.save(OUT / filename, "PNG", optimize=True)


def draw_email_or_note(filename: str, app_title: str, subject: str, subtitle: str, body_lines: list[str], dark: bool = False) -> None:
    w, h = 580, 480
    bg = (24, 28, 34) if dark else (248, 249, 251)
    card = (34, 40, 48) if dark else (255, 255, 255)
    fg = (238, 242, 246) if dark else (24, 28, 34)
    muted = (160, 172, 184) if dark else (95, 106, 118)
    border = (60, 70, 82) if dark else (210, 216, 224)

    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 60], fill=(32, 74, 110))
    d.text((24, 30), app_title, fill=(255, 255, 255), font=load_font(20, bold=True), anchor="lm")

    d.rounded_rectangle([24, 82, w - 24, h - 24], radius=10, fill=card, outline=border, width=2)
    d.text((46, 106), subject, fill=fg, font=load_font(22, bold=True))
    d.text((46, 140), subtitle, fill=muted, font=load_font(15, bold=False))
    d.line([(46, 172), (w - 46, 172)], fill=border, width=1)

    y = 194
    f_body = load_font(19, bold=False)
    for line in body_lines:
        d.text((46, y), line, fill=fg, font=f_body)
        y += 38
    img.save(OUT / filename, "PNG", optimize=True)


def main() -> None:
    # --- Spanish receipts ---
    draw_receipt(
        "es-receipt-1.png",
        "PANADERÍA SOL NACIENTE",
        "Avenida Central #12 - Ejemplo",
        ["Fecha: 14/11/2026   Hora: 08:42", "Factura: PSN-00412"],
        [
            ("1x Pan campesino", "CRC 1.800"),
            ("2x Empanada de queso", "CRC 2.400"),
            ("1x Café negro", "CRC 1.150"),
        ],
        [
            ("Subtotal", "CRC 5.350", False),
            ("IVA 13%", "CRC 695", False),
            ("TOTAL A PAGAR", "CRC 6.045", True),
        ],
        ["Pago: Tarjeta ****1024", "Gracias por su compra"],
    )
    draw_receipt(
        "es-receipt-2.png",
        "FARMACIA BRISA DEL SUR",
        "Calle Roble #40 - Ejemplo",
        ["Fecha: 09/11/2026   Caja: 02", "Ticket: FBS-1920"],
        [
            ("Paracetamol 500mg", "$4.20"),
            ("Curitas x20", "$3.50"),
            ("Alcohol en gel", "$5.80"),
        ],
        [
            ("Subtotal", "$13.50", False),
            ("Descuento cliente", "-$1.50", False),
            ("TOTAL", "$12.00", True),
        ],
        ["Pago: Efectivo", "Conserve este comprobante"],
    )
    draw_receipt(
        "es-receipt-3.png",
        "CAFÉ LA CUMBRE",
        "Plaza Sur #8 - Ejemplo",
        ["Fecha: 12/11/2026   Mesa: 7", "Mesero: Mateo Prueba"],
        [
            ("2x Capuchino", "$7.00"),
            ("1x Tostada de palta", "$6.50"),
            ("1x Jugo de naranja", "$3.25"),
        ],
        [
            ("Subtotal", "$16.75", False),
            ("Propina 10%", "$1.68", False),
            ("TOTAL", "$18.43", True),
        ],
        ["Pago: Tarjeta", "Vuelva pronto"],
    )
    draw_receipt(
        "es-receipt-4.png",
        "FERRETERÍA EL ROBLE",
        "Boulevard Norte #5 - Ejemplo",
        ["Fecha: 15/11/2026   Caja: 01", "Recibo: FER-881"],
        [
            ("Martillo carpintero", "$14.90"),
            ("Caja tornillos 2\"", "$6.30"),
            ("Cinta métrica 5m", "$8.40"),
            ("Lija fina x4", "$3.20"),
        ],
        [
            ("TOTAL", "$32.80", True),
            ("Efectivo recibido", "$40.00", False),
            ("Cambio", "$7.20", False),
        ],
        ["Garantía 30 días con recibo"],
    )

    # --- English receipts ---
    draw_receipt(
        "en-receipt-1.png",
        "OAKRIDGE BAKERY",
        "140 Elm St - Sample Town",
        ["Date: 11/14/2026   Time: 08:35", "Receipt: OB-2041"],
        [
            ("1x Sourdough Loaf", "$6.50"),
            ("2x Almond Croissant", "$9.00"),
            ("1x Drip Coffee", "$3.75"),
        ],
        [
            ("Subtotal", "$19.25", False),
            ("Tax 8%", "$1.54", False),
            ("TOTAL", "$20.79", True),
        ],
        ["Visa ****4012", "Thank you for visiting"],
    )
    draw_receipt(
        "en-receipt-2.png",
        "MAPLE STREET PHARMACY",
        "82 Maple St - Sample Town",
        ["Date: 11/09/2026   Reg: 03", "Cashier: Nora Sample"],
        [
            ("Ibuprofen 200mg", "$7.49"),
            ("Bandages 30ct", "$4.25"),
            ("Hand Sanitizer", "$3.99"),
        ],
        [
            ("Subtotal", "$15.73", False),
            ("Coupon Discount", "-$2.00", False),
            ("TOTAL", "$13.73", True),
        ],
        ["Paid: Debit Card", "Keep receipt for returns"],
    )
    draw_receipt(
        "en-receipt-3.png",
        "HARBOR COFFEE HOUSE",
        "19 Pier Rd - Sample Town",
        ["Order: #418   Table: 12", "Date: 11/12/2026"],
        [
            ("2x Oat Latte", "$11.50"),
            ("1x Blueberry Muffin", "$4.25"),
            ("1x Cold Brew", "$4.75"),
        ],
        [
            ("Subtotal", "$20.50", False),
            ("Tip", "$3.00", False),
            ("TOTAL", "$23.50", True),
        ],
        ["Paid: Contactless", "Have a great day"],
    )
    draw_receipt(
        "en-receipt-4.png",
        "CEDAR HARDWARE CO.",
        "55 Cedar Ave - Sample Town",
        ["Date: 11/15/2026   Reg: 01", "Ticket: CH-512"],
        [
            ("Claw Hammer", "$16.50"),
            ("Wood Screws Box", "$8.20"),
            ("Tape Measure 16ft", "$9.80"),
        ],
        [
            ("TOTAL", "$34.50", True),
            ("Cash Tendered", "$50.00", False),
            ("Change Due", "$15.50", False),
        ],
        ["30-day return with receipt"],
    )

    # --- Spanish documents ---
    draw_document(
        "es-doc-1.png",
        "CLÍNICA EL MIRADOR",
        "Tarjeta de Cita Médica",
        [
            ("Paciente:", "Elena Demo"),
            ("Especialidad:", "Odontología"),
            ("Doctora:", "Dra. Sofía Vega"),
            ("Fecha:", "Jueves 19 de noviembre de 2026"),
            ("Hora:", "10:30 AM"),
            ("Consultorio:", "204"),
        ],
        "Indicaciones: llegar 15 minutos antes con documento.",
        (24, 92, 118),
    )
    draw_document(
        "es-doc-2.png",
        "ENERGÍA DEL VALLE",
        "Factura de Servicio Eléctrico",
        [
            ("Contrato:", "EV-84920"),
            ("Titular:", "Carlos Demo"),
            ("Período:", "Octubre 2026"),
            ("Consumo:", "248 kWh"),
            ("Monto a pagar:", "$46.80"),
            ("Fecha límite:", "25/11/2026"),
        ],
        "Consultas: soporte@energiavalle.example",
        (35, 84, 58),
    )
    draw_document(
        "es-doc-3.png",
        "TRANSPORTES CORDILLERA",
        "Boleto de Autobús",
        [
            ("Pasajero:", "Lucía Prueba"),
            ("Ruta:", "San José -> Liberia"),
            ("Fecha:", "22/11/2026"),
            ("Salida:", "07:45"),
            ("Andén:", "9"),
            ("Asiento:", "14B"),
        ],
        "Presentarse en el andén 20 minutos antes de la salida.",
        (118, 52, 34),
    )
    draw_document(
        "es-doc-4.png",
        "BOTICA CENTRAL",
        "Etiqueta de Receta",
        [
            ("Medicamento:", "Amoxicilina 500 mg"),
            ("Dosis:", "Tomar 1 cápsula cada 8 horas"),
            ("Duración:", "Durante 7 días"),
            ("Vía:", "Oral, con alimentos"),
            ("Vence:", "08/2028"),
        ],
        "Importante: completar los 7 días sin suspender el tratamiento.",
        (76, 56, 124),
    )

    # --- English documents ---
    draw_document(
        "en-doc-1.png",
        "PINECREST DENTAL CLINIC",
        "Appointment Reminder",
        [
            ("Patient:", "Maya Sample"),
            ("Provider:", "Dr. Owen Grant"),
            ("Date:", "Friday, November 20, 2026"),
            ("Time:", "2:15 PM"),
            ("Suite:", "310"),
        ],
        "Note: Please arrive 10 minutes early with a photo ID.",
        (28, 88, 128),
    )
    draw_document(
        "en-doc-2.png",
        "RIVERBEND WATER UTILITY",
        "Monthly Water Statement",
        [
            ("Account:", "RW-73190"),
            ("Period:", "Oct 1 - Oct 31, 2026"),
            ("Usage:", "4,200 gallons"),
            ("Amount Due:", "$58.40"),
            ("Due Date:", "November 28, 2026"),
        ],
        "Billing help: billing@riverbend.example",
        (26, 98, 92),
    )
    draw_document(
        "en-doc-3.png",
        "NORTHLINE RAIL",
        "Train Boarding Pass",
        [
            ("Route:", "Brookside -> Westfield"),
            ("Date:", "Nov 24, 2026"),
            ("Departure:", "08:20 AM"),
            ("Platform:", "6"),
            ("Car / Seat:", "Car 3, Seat 22A"),
        ],
        "Doors close 2 minutes before scheduled departure.",
        (134, 48, 44),
    )
    draw_document(
        "en-doc-4.png",
        "SUMMIT PHARMACY",
        "Prescription Label",
        [
            ("Medication:", "Azithromycin 250 mg"),
            ("Day 1 Dose:", "Take 2 tablets on day 1"),
            ("Days 2-5:", "Then 1 tablet daily for 4 days"),
            ("Refills left:", "0"),
            ("Discard after:", "11/2027"),
        ],
        "Store at room temperature away from moisture.",
        (82, 54, 118),
    )

    # --- Spanish signs ---
    draw_sign(
        "es-sign-1.png",
        "BIBLIOTECA MUNICIPAL",
        [
            ("HORARIO DE ATENCIÓN", True),
            ("Lunes a Viernes: 8:00 a 18:00", False),
            ("Sábados: 9:00 a 13:00", True),
            ("Domingos y feriados: CERRADO", False),
        ],
        bg=(250, 252, 255),
        header_bg=(22, 72, 124),
        fg=(24, 34, 46),
        border=(22, 72, 124),
    )
    draw_sign(
        "es-sign-2.png",
        "ESTACIONAMIENTO PÚBLICO",
        [
            ("Primera hora: $2.00", False),
            ("Hora adicional: $1.50", False),
            ("Máximo diario: $10.00", False),
            ("DOMINGOS: GRATIS", True),
        ],
        bg=(255, 252, 240),
        header_bg=(30, 102, 62),
        fg=(25, 35, 28),
        border=(30, 102, 62),
    )
    draw_sign(
        "es-sign-3.png",
        "AVISO DE MANTENIMIENTO",
        [
            ("ELEVADOR B FUERA DE SERVICIO", True),
            ("Miércoles 18 de noviembre", False),
            ("De 09:00 a 12:30", True),
            ("Usar escalera norte o Elevador A", False),
        ],
        bg=(255, 248, 236),
        header_bg=(184, 72, 28),
        fg=(45, 25, 18),
        border=(184, 72, 28),
    )
    draw_sign(
        "es-sign-4.png",
        "WI-FI PARA CLIENTES",
        [
            ("Café Brisa", True),
            ("Red: CafeBrisa_Invitados", True),
            ("Clave: luna-4829", True),
            ("Tiempo libre: 2 horas", False),
        ],
        bg=(245, 250, 252),
        header_bg=(32, 92, 108),
        fg=(22, 42, 48),
        border=(32, 92, 108),
    )

    # --- English signs ---
    draw_sign(
        "en-sign-1.png",
        "WESTSIDE POST OFFICE",
        [
            ("OPENING HOURS", True),
            ("Mon - Fri: 8:30 AM - 5:00 PM", False),
            ("Saturday: 9:00 AM - 12:30 PM", True),
            ("Sunday: CLOSED", False),
        ],
        bg=(250, 252, 255),
        header_bg=(28, 64, 128),
        fg=(24, 34, 46),
        border=(28, 64, 128),
    )
    draw_sign(
        "en-sign-2.png",
        "PARKING NOTICE - ZONE C",
        [
            ("2-Hour Parking: Mon-Sat 8 AM - 6 PM", False),
            ("NO PARKING TUESDAY 7 AM - 9 AM", True),
            ("Street Cleaning", True),
            ("Sundays: No Limit", False),
        ],
        bg=(255, 253, 245),
        header_bg=(176, 36, 36),
        fg=(36, 20, 20),
        border=(176, 36, 36),
    )
    draw_sign(
        "en-sign-3.png",
        "MAINTENANCE NOTICE",
        [
            ("ELEVATOR 2 OUT OF SERVICE", True),
            ("Thursday, Nov 19", False),
            ("1:00 PM to 4:30 PM", True),
            ("Please use Elevator 1 or South Stairs", False),
        ],
        bg=(255, 249, 238),
        header_bg=(186, 86, 22),
        fg=(44, 28, 16),
        border=(186, 86, 22),
    )
    draw_sign(
        "en-sign-4.png",
        "GUEST WI-FI",
        [
            ("Harbor Bookshop", True),
            ("Network: HarborBooks_Guest", True),
            ("Password: cedar-7391", True),
            ("Ask at counter for power outlets", False),
        ],
        bg=(244, 250, 248),
        header_bg=(34, 98, 86),
        fg=(20, 44, 38),
        border=(34, 98, 86),
    )

    # --- Spanish screenshots of text ---
    draw_chat_screenshot(
        "es-screen-1.png",
        "Grupo Familia",
        [
            ("Ana Demo", "¿Alguien sabe el código del\nportón nuevo?", "18:12", False),
            ("Diego Prueba", "Sí, lo cambiaron ayer a 6492#,\ny la cena es a las 8pm en casa\nde tía Rosa.", "18:14", True),
        ],
    )
    draw_email_or_note(
        "es-screen-2.png",
        "Correo",
        "Tu pedido #NV-5190 está en camino",
        "De: envios@tiendanorte.example",
        [
            "Hola Elena Demo,",
            "Entrega estimada: Viernes 20 nov",
            "Horario: antes de las 17:00",
            "Código de entrega: 834",
            "Presenta este código al mensajero.",
        ],
        dark=False,
    )
    draw_email_or_note(
        "es-screen-3.png",
        "Notas",
        "Lista viaje montaña",
        "Editado hoy 19:20",
        [
            "- Carpa y linterna",
            "- Botiquín básico",
            "- Recoger llaves en recepción",
            "  antes de las 16:00",
            "- Contacto: reservas@pinos.example",
        ],
        dark=True,
    )

    # --- English screenshots of text ---
    draw_chat_screenshot(
        "en-screen-1.png",
        "Study Group",
        [
            ("Sam Demo", "Did they move our Friday\nlab room?", "14:05", False),
            ("Priya Sample", "Yes, it moved to Hall 4B at\n11:30 AM. Bring a laptop.", "14:07", True),
        ],
    )
    draw_email_or_note(
        "en-screen-2.png",
        "Mail",
        "Order #BK-9042 out for delivery",
        "From: orders@northbooks.example",
        [
            "Hi Maya Sample,",
            "Expected arrival: Monday Nov 23",
            "Delivery window: by 6:00 PM",
            "Locker pickup code: 5719",
            "Enter the code at Locker Bank B.",
        ],
        dark=False,
    )
    draw_email_or_note(
        "en-screen-3.png",
        "Notes",
        "Weekend Cabin Checklist",
        "Edited today 7:15 PM",
        [
            "- Sleeping bags and flashlights",
            "- First-aid kit",
            "- Pick up gate pass at front desk",
            "  before 3:30 PM",
            "- Host email: cabin@lakeview.example",
        ],
        dark=True,
    )


if __name__ == "__main__":
    main()
    print(f"Generated 30 images in {OUT}")
