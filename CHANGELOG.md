# Changelog

All notable changes to this project are documented in this file. This project follows [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2027-01-02

### Fixes

- Keep suggestion buttons inside their fields (prescriptions)
- Explain that second directions are left out (codes). Records imported with 1.0.0 may lack such lines without a warning. Open "QR の原文を見る" on the record to compare it with the original.
- Update jahis-techo-codec to 1.1.0 (codecs). Crafted QR codes can no longer use up the memory, and more kinds of left-out lines are reported.

### Other

- Reuse unchanged Debian source images (release)

## [1.0.0] - 2027-01-01

The first public release. The user interface is in Japanese only.

### Features

- **Records**: keep prescriptions and over-the-counter medicines with hospitals, pharmacies, conditions, and costs. Import JAHIS QR codes with the camera or from images.
- **Doses and stock**: calculate the remaining amount from the dosing schedule, record taken doses, and adjust to time differences when traveling.
- **Notifications**: send emails at dosing times and when a medicine is running low.
- **Sharing**: let family members view or edit records, limited by person, record, field, and expiry date.
- **Printing**: print records in the form of a medication notebook.
- **Security**: serve HTTPS without extra software, and protect logins with two-factor authentication and passkeys. Administrators cannot view the records of others in the app.
- **Container images**: provide images for linux/amd64 and linux/arm64. The arm64 image has been tested only in an emulator.
