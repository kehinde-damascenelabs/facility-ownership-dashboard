// One entry per operator whose website the tool can read.
// Adding an operator means adding an entry here and a scraper in src/site/.
export const OPERATORS = {
  bellhaven: {
    key: 'bellhaven',
    name: 'Bellhaven Senior Living',
    // The CRM account that facilities point to through parent_id.
    crmParentName: 'Bellhaven Senior Living (Parent Account)',
    // Words that only say who the operator is. They are ignored when looking
    // for a similarly named record.
    brandWords: ['bellhaven'],
    siteUrlEnv: 'BELLHAVEN_SITE_URL',
    scraper: 'bellhaven',
    // Website care offering -> the CRM's care_type wording.
    careTypeMap: {
      'Assisted Living': 'Assisted Living',
      'Memory Support': 'Memory Care',
      'Short-Term Rehabilitation & Nursing': 'Skilled Nursing',
    },
  },
};

export const DEFAULT_OPERATOR = 'bellhaven';
