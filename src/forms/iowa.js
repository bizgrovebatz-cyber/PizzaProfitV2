// Iowa food safety checklist for store visits. Public rules, not part of the OA score.
// Iowa Administrative Code 481-31.1 adopts the 2017 FDA Food Code with Supplement (latest amendment 3/11/2026).
// Inspectors write violations as Priority (P), Priority Foundation (Pf) or Core (C).
// Sources: https://www.legis.iowa.gov/docs/iac/chapter/09-30-2026.481.31.pdf and https://food.iowa.gov

export const LEVELS = { P: 'Priority', Pf: 'Priority Foundation', C: 'Core' };

export const IOWA_SECTIONS = [
  {
    title: "Management and people",
    items: [
      { key: 'ia1', level: 'Pf', label: "Person in charge present and able to answer food safety questions" },
      { key: 'ia2', level: 'C', label: "At least one Certified Food Protection Manager (for example, ServSafe Manager) employed. Under Iowa 31.1(2) the CFPM doesn't have to be on every shift if the store's food safety controls are in place. A store found out of compliance gets 6 months to fix it." },
      { key: 'ia3', level: 'P', label: "Employee health policy in place, with team members aware they must report vomiting, diarrhea, jaundice, sore throat with fever, and diagnosed illness (Norovirus, Salmonella, Shigella, E. coli STEC, Hepatitis A)" },
      { key: 'ia4', level: 'P', label: "Sick or excluded team members not working with food" },
      { key: 'ia5', level: 'C', label: "No eating, drinking (except a covered cup with a straw, stored away from food) or tobacco in prep areas" },
      { key: 'ia6', level: 'C', label: "Hair restraints worn; clean outer clothing; no jewelry on hands or arms except a plain band" },
    ],
  },
  {
    title: "Hands",
    items: [
      { key: 'ia7', level: 'P', label: "Hands washed properly and when required (after restroom, raw meat, touching face or phone, trash, and between tasks)" },
      { key: 'ia8', level: 'P', label: "No bare-hand contact with ready-to-eat food (gloves or utensils on toppings after bake, cut pizza, salads, desserts)" },
      { key: 'ia9', level: 'Pf', label: "Hand sinks accessible, not blocked or used for anything else, with hot water, soap, paper towels and a handwashing sign" },
    ],
  },
  {
    title: "Temperatures",
    items: [
      { key: 'ia10', level: 'P', label: "Cold holding at 41°F or below (makeline rails, walk-in, reach-ins)" },
      { key: 'ia11', level: 'P', label: "Hot holding at 135°F or above (anything held in a heated cabinet or warmer)" },
      { key: 'ia12', level: 'P', label: "Cooking: products reach the required temperatures (poultry and wings 165°F). The OA end-bake check of 180-198°F covers pizza." },
      { key: 'ia13', level: 'P', label: "Cooling: 135°F to 70°F within 2 hours, then 70°F to 41°F within 4 more hours (any cooked product saved for later)" },
      { key: 'ia14', level: 'P', label: "Reheating for hot holding to 165°F within 2 hours" },
      { key: 'ia15', level: 'Pf', label: "Working, accurate probe thermometer available (calibrated, 0-220°F); thermometers in every cooler" },
      { key: 'ia16', level: 'C', label: "Thawing done properly: under refrigeration, or under cold running water (cheese and dough per Domino's system)" },
    ],
  },
  {
    title: "Date marking and food source",
    items: [
      { key: 'ia17', level: 'Pf', label: "Ready-to-eat TCS food held over 24 hours is date marked, used within 7 days at 41°F (prep day counts as day 1)" },
      { key: 'ia18', level: 'P', label: "No food past its discard date or expired" },
      { key: 'ia19', level: 'P', label: "Food from approved sources only (Domino's supply chain); no home-prepared food" },
      { key: 'ia20', level: 'P', label: "Food in good condition, safe and not spoiled, moldy or contaminated" },
      { key: 'ia21', level: 'C', label: "Food stored 6 inches off the floor, covered, labeled with its common name once out of the original package" },
    ],
  },
  {
    title: "Cross-contamination",
    items: [
      { key: 'ia22', level: 'P', label: "Raw meat and poultry stored below and away from ready-to-eat food" },
      { key: 'ia23', level: 'P', label: "Food-contact surfaces cleaned and sanitized (makeline, cut table, pizza screens, pans, utensils)" },
      { key: 'ia24', level: 'Pf', label: "Sanitizer at the right strength and test strips on hand (chlorine 50-100 ppm, or quat per label); wiping cloths kept in sanitizer" },
      { key: 'ia25', level: 'C', label: "Three-compartment sink set up correctly: wash, rinse, sanitize, air dry" },
      { key: 'ia26', level: 'C', label: "Utensils in use stored properly between uses; clean equipment stored inverted or covered" },
    ],
  },
  {
    title: "Chemicals",
    items: [
      { key: 'ia27', level: 'P', label: "Chemicals labeled, and stored below and away from food, single-use items and prep surfaces" },
      { key: 'ia28', level: 'P', label: "Only approved chemicals, used per their label" },
    ],
  },
  {
    title: "Facility",
    items: [
      { key: 'ia29', level: 'P', label: "Hot and cold potable water available; no backflow (sprayer heads above flood rim, air gaps)" },
      { key: 'ia30', level: 'Pf', label: "Sewage and wastewater disposed of properly; no standing water or leaks" },
      { key: 'ia31', level: 'P', label: "No insects, rodents or animals present; no signs of droppings" },
      { key: 'ia32', level: 'C', label: "Outside openings protected (doors closed, screens, door sweeps)" },
      { key: 'ia33', level: 'C', label: "Floors, walls and ceilings clean and in good repair; adequate lighting with shielded bulbs over food" },
      { key: 'ia34', level: 'C', label: "Toilet room clean and stocked, with a self-closing door" },
      { key: 'ia35', level: 'C', label: "Dumpster area clean; lids closed" },
      { key: 'ia36', level: 'C', label: "Food license posted and current; most recent inspection report available" },
    ],
  },
];

export const IOWA_ITEMS = IOWA_SECTIONS.flatMap((s) => s.items.map((i) => ({ ...i, group: s.title })));
