-- Сначала выполнить booking.sql в пустой временной базе SQLite.
-- В конце примера данные откатываются.
BEGIN;

INSERT INTO patient(id) VALUES ('P-01'), ('P-02');
INSERT INTO policy(id, patient_id) VALUES ('POL-01','P-01'), ('POL-02','P-02');
INSERT INTO slot(id, clinic_id, doctor_id, service_id, starts_at, ends_at, price_rub)
VALUES ('S-17','C-01','D-07','SV-01','2026-12-22T11:30:00Z','2026-12-22T12:00:00Z',2500);
INSERT INTO booking_command(patient_id, command_key, slot_id, service_id, policy_id, created_at)
VALUES ('P-01','K-101','S-17','SV-01','POL-01','2026-12-17T07:00:00Z'),
       ('P-02','K-102','S-17','SV-01','POL-02','2026-12-17T07:03:00Z'),
       ('P-01','K-103','S-17','SV-01','POL-01','2026-12-17T07:04:00Z');

-- Пациент 1 занял слот и затем отменил визит.
INSERT INTO appointment(id, mis_booking_id, patient_id, command_key, slot_id, policy_id, status, confirmed_at)
VALUES ('B-101','M-101','P-01','K-101','S-17','POL-01','CONFIRMED','2026-12-17T07:00:00Z');
INSERT INTO approval_request(id, appointment_id, revision, status, created_at, decision_due_at)
VALUES ('R-101','B-101',1,'PENDING','2026-12-17T07:00:00Z','2026-12-17T11:00:00Z');
UPDATE appointment SET status = 'CANCELLED' WHERE id = 'B-101';
UPDATE approval_request SET status = 'CLOSED' WHERE id = 'R-101';

-- На освободившееся время записался пациент 2.
INSERT INTO appointment(id, mis_booking_id, patient_id, command_key, slot_id, policy_id, status, confirmed_at)
VALUES ('B-102','M-102','P-02','K-102','S-17','POL-02','CONFIRMED','2026-12-17T07:03:00Z');
INSERT INTO approval_request(id, appointment_id, revision, status, created_at, decision_due_at)
VALUES ('R-102','B-102',1,'PENDING','2026-12-17T07:03:00Z','2026-12-17T11:03:00Z');

-- Только в примере подавляем ожидаемый конфликт этого конкретного индекса.
INSERT INTO appointment(id, mis_booking_id, patient_id, command_key, slot_id, policy_id, status, confirmed_at)
VALUES ('B-103','M-103','P-01','K-103','S-17','POL-01','CONFIRMED','2026-12-17T07:04:00Z')
ON CONFLICT(slot_id) WHERE status = 'CONFIRMED' DO NOTHING;
SELECT changes() AS extra_bookings;

SELECT a.id, a.status, r.id, r.status
FROM appointment AS a
JOIN approval_request AS r ON r.appointment_id = a.id
WHERE a.slot_id = 'S-17'
ORDER BY a.id;

ROLLBACK;
