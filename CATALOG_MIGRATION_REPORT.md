# Catalog migration report (Prompt 62)

Catalog structure version: **2**. Old requests keep the `catalog_version_id` they were created with. Nothing is deleted.

The repository seed has no vendor service rows. When `20260355000001_catalog_restructure_p62.sql` runs, `catalog_restructure_p62_up()` writes one `catalog_restructure_log` row for every vendor service it moves. If the `services` table does not yet contain both the old and the new slug, that pair is skipped and the log stays empty.

## Remap rules

| From | To | Rates |
| --- | --- | --- |
| car-hire or car-hire-with-driver / hourly-with-driver | auto-services / car-rental-with-driver | Copied unchanged |
| car-hire or car-hire-with-driver / daily-with-driver | auto-services / car-rental-with-driver | Copied unchanged. Merged onto the hourly row when both exist |
| car-hire or car-hire-with-driver / airport-transfer | auto-services / airport-transfer | Copied unchanged |
| car-hire or car-hire-with-driver / wedding-car | auto-services / car-rental-with-driver | Copied unchanged |
| auto-services / mechanic | auto-services / engine-and-mechanical-repair | Copied unchanged. Vehicle type `car` becomes `sedan` |
| auto-services / car-wash | auto-services / car-wash-and-detailing | Copied unchanged |
| auto-services / towing | auto-services / towing | Unchanged |

Car rental with a driver and self-drive rental use a handover check and a security deposit. They are not a paid pre-sale inspection.

## Notice sent to a remapped vendor

AskAlert updated the catalog. {old service} is now {new service} under Auto Services. Your prices are unchanged. Open My Services to review.

## Alias redirects

`car-hire` is archived and `redirect_slug` is `auto-services`. Phrases such as "car hire", "hourly with driver", and "wedding car" resolve to Auto Services. "plumber", "plomba", "plumba", and "olutun omi" resolve to Home care / plumbing.

## Reverse

`select public.catalog_restructure_p62_down();` puts remapped vendor services back and clears the archive flag on car hire. It does not delete rows.
