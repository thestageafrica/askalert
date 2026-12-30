# Request flow audit

Every live category, type and service in the repo catalog was walked from the first step to the last: 11 categories, 68 services, 386 combinations of type and service. The walk is now an automated check, `apps/web/src/lib/app/request-plan.test.tsx`. It draws each step and fails when a step has nothing to answer and is not the review.

## What was wrong, and what was done

| Category | Service | Step | Problem | Fix |
|---|---|---|---|---|
| Events | Photography, Videography, Event planning, Sound & lighting | Details | "How much for each service? Enter the quantity", and no input (40 combinations) | The step is left out when there is nothing to ask |
| Shortlets | Weekly stay, Monthly stay, Cleaning add-on | Details | The same (21 combinations). This is the one you saw | The same |
| Professional services | Project package | Details | The same (4 combinations) | The same |
| All with a quantity | All | Details | Vague title: "How much for each service?" | "How many?", with the unit in the question: "How many guests for Catering?" |
| All with a quantity | All | Details | 1.5 guests was accepted | Whole numbers only, and the message names the service |
| All | All | Details | Required questions could be left empty: Subject, Measurements, Who supplies the fabric, Hourly or daily, What is wrong | They must be answered. Where a buyer may not know, the hint says "Not sure? Write "not sure"" |
| Tailoring, Auto (car rental with driver) | All | Details | "Who supplies the fabric" and "Hourly or daily" were empty text boxes although they have two set answers | Two buttons to pick from |
| Home care | AC repair, Plumbing | Details | "What is wrong" was asked twice on one page | Asked once |
| All with an inspection | All | Photos and notes | The same words were asked again on the next step, writing over the first answer | That step asks for photos only |
| Tailoring | All | Details | "Reference photos" was a text box | Removed: the photos step does this |
| Tailoring | All | Date | "Required delivery date" was never asked | The date step now has that name. "Event date" is asked as an optional date |
| Events, Shortlets | All | Date | Plain "Date" although the catalog calls it "Event date" or "Check-in date" | The catalog's own name is used. The end date of a stay is "Check-out date" |
| Real estate | Property viewing | Date | The viewing day was asked, and then "When do you need this?" asked again | The viewing day is the date; the second question is gone |
| All | All | Which service | Units shown as "Quantity", "Items", "Units"; and "What should they do?" for a flat or a viewing | "Which service do you need?" and "Priced by the number of guests, usually from 50" |
| All | All | First step | It said "Step 2 of 10", because the category was counted although it comes with the page | Only the steps this request has are counted |
| All | All | First step | Back did nothing | Back goes to the list of services |
| All | All | Any | A saved draft could open on a step its service no longer has | It moves to the next one |
| All | All | Review | "No private venue text" | "No address added" |

## Looked at and left as it is

| Category | Step | Why |
|---|---|---|
| All | Photos, Budget | Optional, and they say so. Photos has "Skip" |
| All | How involved | Always two choices or more (find only, chat through AskAlert) |
| All with a usual minimum | Details | Below the usual minimum (for example 50 guests for catering) is allowed, and the usual number is shown. Refusing it would turn buyers away; vendors can still say no |
| All with an inspection | Date | The inspection day and the job day are two different days, so both are asked |
| Tutors, online lessons | Location | An area is still asked, because vendors are matched by area |
| Events, photography and the others with no question | Details | A question such as "How many hours?" would help vendors. That is a catalog choice: add it in Admin, Catalog, and the step appears by itself |

## Every service, as it is now

"Details" is what the details step asks. Every request also has: type, service, photos and notes, area, budget, how involved, review.

| Category | Service | Types | Details | Name of the date | Steps |
|---|---|---|---|---|---|
| Events | Catering | all | How many guests? | Event date | 9 |
| Events | Small chops | all | How many guests? | Event date | 9 |
| Events | Cakes | all | How many cakes? | Event date | 9 |
| Events | Drinks & bar | all | How many guests? | Event date | 9 |
| Events | Photography | all | nothing to ask: step left out | Event date | 8 |
| Events | Videography | all | nothing to ask: step left out | Event date | 8 |
| Events | MC / compere | all | How many hours? | Event date | 9 |
| Events | DJ | all | How many hours? | Event date | 9 |
| Events | Live band | all | How many hours? | Event date | 9 |
| Events | Decor | all | How many guests? | Event date | 9 |
| Events | Makeup & gele | all | How many people? | Event date | 9 |
| Events | Canopy, chairs & tables | all | How many guests? | Event date | 9 |
| Events | Event planning | all | nothing to ask: step left out | Event date | 8 |
| Events | Ushers | all | How many ushers? | Event date | 9 |
| Events | Sound & lighting | all | nothing to ask: step left out | Event date | 8 |
| Events | Venue | all | How many guests? | Event date | 9 |
| Shortlets | Nightly stay | all | How many nights? | Check-in date | 9 |
| Shortlets | Weekly stay | all | nothing to ask: step left out | Check-in date | 8 |
| Shortlets | Monthly stay | all | nothing to ask: step left out | Check-in date | 8 |
| Shortlets | Airport pickup | all | How many passengers? | Check-in date | 9 |
| Shortlets | Cleaning add-on | all | nothing to ask: step left out | Check-in date | 8 |
| Security | Guards | all | How many guards? | Date | 9 |
| Security | Bouncers | Event, VIP | How many bouncers? | Date | 9 |
| Security | CCTV monitoring | all | words, inspection ticked | Date | 9 |
| Security | Patrol | all | How many hours? | Date | 9 |
| Security | Armed escort | Corporate, VIP | words, inspection ticked | Date | 9 |
| Beauty at home | Makeup | all | How many people? | Date | 9 |
| Beauty at home | Hair styling | all | How many people? | Date | 9 |
| Beauty at home | Gele tying | all | How many people? | Date | 9 |
| Beauty at home | Nails | all | How many people? | Date | 9 |
| Beauty at home | Lashes | all | How many people? | Date | 9 |
| Beauty at home | Barbing / Haircut | all | How many people? | Date | 9 |
| Home care | AC repair | all | words (required), inspection ticked | Date | 9 |
| Home care | AC servicing | all | How many units? | Date | 9 |
| Home care | Deep cleaning | all | How many bedrooms? | Date | 9 |
| Home care | Electrical | all | words, inspection ticked | Date | 9 |
| Home care | Fumigation | all | How many rooms? | Date | 9 |
| Home care | Generator repair and servicing | all | words, inspection ticked | Date | 9 |
| Home care | Laundry | Apartment, House, Office, Estate | How many items? | Date | 9 |
| Home care | Plumbing | all | words (required), inspection ticked | Date | 9 |
| Home care | Refrigerator and freezer repair | all | words, inspection ticked | Date | 9 |
| Home care | Solar and inverter | all | words, inspection ticked | Date | 9 |
| Auto Services | Auto electrical | all | words, inspection ticked | Date | 9 |
| Auto Services | Brakes and suspension | all | words, inspection ticked | Date | 9 |
| Auto Services | Car AC | Sedan, SUV, Luxury, Van and bus, Truck | words, inspection optional | Date | 9 |
| Auto Services | Car rental with driver | Sedan, SUV, Luxury, Van and bus, Truck | How many hours?; Hourly or daily (pick one), required | Date | 9 |
| Auto Services | Car wash and detailing | all | How many vehicles? | Date | 9 |
| Auto Services | Diagnostics and inspection | all | words, inspection optional | Date | 9 |
| Auto Services | Engine and mechanical repair | all | words, inspection ticked | Date | 9 |
| Auto Services | Self-drive car rental | Sedan, SUV, Luxury, Van and bus | How many days? | Date | 9 |
| Auto Services | Towing | all | How many hours? | Date | 9 |
| Auto Services | Tyres and wheels | all | How many tyres? | Date | 9 |
| Tailoring and Bespoke Fashion | Bulk aso-ebi sewing | Aso-ebi (group) | How many outfits?; Who supplies the fabric (pick one), required; Event date, optional; Measurements, required | Required delivery date | 9 |
| Tailoring and Bespoke Fashion | Custom tailoring | Aso-ebi (group), Native wear (men), Native wear (women), Bridal and wedding attire, Corporate and uniform | How many outfits?; Who supplies the fabric (pick one), required; Event date, optional; Measurements, required | Required delivery date | 9 |
| Tailoring and Bespoke Fashion | Embroidery and beading | Aso-ebi (group), Native wear (women), Bridal and wedding attire | How many pieces?; Who supplies the fabric (pick one), required; Event date, optional; Measurements, required | Required delivery date | 9 |
| Tailoring and Bespoke Fashion | Alterations and repairs | Native wear (men), Native wear (women), Corporate and uniform, Alterations | How many pieces?; Who supplies the fabric (pick one), required; Event date, optional; Measurements, required | Required delivery date | 9 |
| Carpentry and Interior Finishing | Custom furniture | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | Doors and frames | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | Flooring | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | Kitchen cabinets | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | Painting | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | POP and ceilings | all | words, inspection ticked | Date | 9 |
| Carpentry and Interior Finishing | Wall panelling | all | words, inspection ticked | Date | 9 |
| Professional services | Hourly consultation | all | How many hours? | Date | 9 |
| Professional services | Project package | all | nothing to ask: step left out | Date | 8 |
| Tutors | Home lessons | all | How many hours?; Subject, required | Date | 9 |
| Tutors | Online lessons | all | How many hours?; Subject, required | Date | 9 |
| Real estate | Property viewing | all | words, viewing day and time | none: the viewing is the day | 8 |

## The production catalog

Yes, it can differ from the repo. The app shows the catalog last published in Admin, and falls back to the one in the repo only when nothing is published or it cannot be read. The new step list works on whichever is shown, so a service with nothing to ask cannot show an empty step there either.

This finds what could still be wrong in production. It only reads, and it reads one row. Paste it in the Supabase SQL editor. No rows means nothing is wrong.

<!-- catalog-check -->
```sql
with c as (
  select x as cat from jsonb_array_elements(public.catalog_get_published() -> 'categories') x where coalesce(x ->> 'status', 'live') in ('live', 'pilot')
), s as (
  select cat, svc from c, jsonb_array_elements(cat -> 'services') svc where coalesce(svc ->> 'status', 'active') = 'active'
), a as (
  select cat ->> 'category_slug' as category, '' as service, q from c, jsonb_array_elements(coalesce(cat -> 'attributes', '[]')) q
  union all select cat ->> 'category_slug', svc ->> 'slug', q from s, jsonb_array_elements(coalesce(svc -> 'attributes', '[]')) q
  union all select cat ->> 'category_slug', 'type ' || (t ->> 'slug'), q from c, jsonb_array_elements(cat -> 'types') t, jsonb_array_elements(coalesce(t -> 'attributes', '[]')) q
)
select category, service, 'A pick-one question with no choices: ' || (q ->> 'label') as problem from a
 where q ->> 'type' in ('select', 'multiselect') and coalesce(jsonb_array_length(q -> 'options'), 0) = 0
union all
select category, service, 'Two required dates, only the first is asked: ' || string_agg(q ->> 'label', ', ') from a
 where q ->> 'type' = 'date' and (q ->> 'required')::boolean group by 1, 2 having count(*) > 1
union all
select cat ->> 'category_slug', svc ->> 'slug', 'Counted, but with no word for what is counted' from s
 where coalesce(svc ->> 'quantity_mode', cat ->> 'quantity_mode', 'count') = 'count' and coalesce(svc ->> 'inspection_mode', 'none') <> 'required'
   and coalesce(svc ->> 'unit_plural', cat ->> 'unit_plural') is null
union all
select cat ->> 'category_slug', '', 'No service can be asked for' from c
 where not exists (select 1 from s where s.cat ->> 'category_slug' = c.cat ->> 'category_slug')
order by 1, 2;
```
