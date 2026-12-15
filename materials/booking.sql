-- SQLite. Фрагмент модели брони и проверки ДМС для пустой базы.
-- Включать проверку внешних ключей на каждом соединении.
PRAGMA foreign_keys = ON;

CREATE TABLE patient (
    id TEXT NOT NULL PRIMARY KEY
);

CREATE TABLE policy (
    id TEXT NOT NULL PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patient(id),
    UNIQUE (id, patient_id)
);

CREATE TABLE slot (
    id TEXT NOT NULL PRIMARY KEY,
    clinic_id TEXT NOT NULL,
    doctor_id TEXT NOT NULL,
    service_id TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    price_rub INTEGER NOT NULL CHECK (price_rub >= 0),
    CHECK (starts_at < ends_at),
    UNIQUE (id, service_id)
);

-- Сохраняется перед первой отправкой в МИС.
CREATE TABLE booking_command (
    patient_id TEXT NOT NULL,
    command_key TEXT NOT NULL,
    slot_id TEXT NOT NULL,
    service_id TEXT NOT NULL,
    policy_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (patient_id, command_key),
    FOREIGN KEY (policy_id, patient_id) REFERENCES policy(id, patient_id),
    FOREIGN KEY (slot_id, service_id) REFERENCES slot(id, service_id),
    UNIQUE (patient_id, command_key, slot_id, policy_id)
);

CREATE TABLE appointment (
    id TEXT NOT NULL PRIMARY KEY,
    mis_booking_id TEXT NOT NULL UNIQUE,
    patient_id TEXT NOT NULL REFERENCES patient(id),
    command_key TEXT NOT NULL,
    slot_id TEXT NOT NULL REFERENCES slot(id),
    policy_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN
        ('CONFIRMED','CANCELLED','RESCHEDULED','COMPLETED','NO_SHOW')),
    payment_mode TEXT NOT NULL DEFAULT 'UNDECIDED'
        CHECK (payment_mode IN ('UNDECIDED','DMS','SELF_PAY')),
    confirmed_at TEXT NOT NULL,
    FOREIGN KEY (patient_id, command_key, slot_id, policy_id)
        REFERENCES booking_command(patient_id, command_key, slot_id, policy_id),
    UNIQUE (patient_id, command_key)
);

-- Прошлые записи на этом же слоте остаются в таблице.
CREATE UNIQUE INDEX one_confirmed_per_slot
    ON appointment(slot_id) WHERE status = 'CONFIRMED';

CREATE TABLE approval_request (
    id TEXT NOT NULL PRIMARY KEY,
    appointment_id TEXT NOT NULL REFERENCES appointment(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    status TEXT NOT NULL CHECK (status IN
        ('PENDING','PAUSED','APPROVED','DENIED','EXPIRED','CLOSED')),
    created_at TEXT NOT NULL,
    decision_due_at TEXT NOT NULL,
    post_count INTEGER NOT NULL DEFAULT 0 CHECK (post_count BETWEEN 0 AND 4),
    next_action TEXT CHECK (next_action IN ('POST','GET')),
    next_at TEXT,
    CHECK (created_at < decision_due_at),
    CHECK ((next_action IS NULL) = (next_at IS NULL)),
    CHECK (status IN ('PENDING','PAUSED') OR next_action IS NULL),
    CHECK (next_action IS NOT 'POST' OR (post_count < 4 AND status = 'PENDING')),
    UNIQUE (appointment_id, revision)
);

CREATE UNIQUE INDEX one_open_check_per_appointment
    ON approval_request(appointment_id) WHERE status IN ('PENDING','PAUSED');

-- Здесь только принятые решения. Поздние события регистрируются в журнале.
CREATE TABLE insurer_decision (
    request_id TEXT NOT NULL PRIMARY KEY REFERENCES approval_request(id),
    decision TEXT NOT NULL CHECK (decision IN ('APPROVED','DENIED')),
    reason_code TEXT,
    letter_id TEXT,
    received_at TEXT NOT NULL,
    CHECK (decision <> 'DENIED' OR length(trim(coalesce(reason_code,''))) > 0)
);

CREATE TABLE notification (
    request_id TEXT NOT NULL REFERENCES approval_request(id),
    event_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (request_id, event_type)
);
