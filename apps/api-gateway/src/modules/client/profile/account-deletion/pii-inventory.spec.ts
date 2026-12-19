import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Inventário de PII da exclusão de conta. Todo model do schema que aponta para
 * Person ou User de cliente precisa estar em exatamente uma lista abaixo. Model
 * novo com `personId`/`userId` quebra este teste até alguém decidir o destino do
 * dado na exclusão (e ajustar `PrismaAccountDeletionRepository.anonymize`).
 */
const ANONYMIZED_OR_DELETED = [
  'Person',
  'User',
  'BusinessCustomer',
  'WaitlistEntry',
  'ReminderJob',
  'Favorite',
  'InAppNotification',
  'BusinessRatingPrompt',
  'BugReports',
  'AppUpdateInteraction',
  'AppReviewEvent',
  'Guest',
  'UserIdentity',
  'SocialLinkChallenge',
  'UploadedMedia',
  'Logs',
];
// Ficam: apontam por id, sem dado pessoal próprio, e o histórico do negócio depende delas.
const KEPT_BY_ID = [
  'Appointment',
  'CustomerPlanSubscription',
  'RecurringAppointmentSeries',
  'BusinessRating',
];
// Só existem para profissional/admin ou não guardam dado do cliente.
const NOT_CUSTOMER_DATA = [
  'Business',
  'BusinessPortfolioFolder',
  'BusinessPortfolioItem',
  'CurrentSelectedBusiness',
  'CustomerServicePlan',
  'ProfessionalProfile',
  'ServiceCombo',
  'UserIntegration',
];

describe('inventário de PII na exclusão de conta', () => {
  const schema = readFileSync(
    join(__dirname, '../../../../../../../prisma/schema.prisma'),
    'utf8',
  );
  const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(
    (m) => ({ name: m[1], body: m[2] }),
  );

  it('todo model que referencia Person ou User está classificado', () => {
    expect(models.length).toBeGreaterThan(40);
    const referencing = models
      .filter((m) => m.name !== 'Person' && m.name !== 'User')
      .filter(
        (m) =>
          /\s(Person|User)\??\s+@relation\(/.test(m.body) ||
          /\b(personId|userId|user_id)\b/.test(m.body),
      )
      .map((m) => m.name);
    const known = new Set([
      ...ANONYMIZED_OR_DELETED,
      ...KEPT_BY_ID,
      ...NOT_CUSTOMER_DATA,
    ]);
    const unclassified = referencing.filter((n) => !known.has(n));
    expect(unclassified).toEqual([]);
  });

  it('as listas não se sobrepõem', () => {
    const all = [...ANONYMIZED_OR_DELETED, ...KEPT_BY_ID, ...NOT_CUSTOMER_DATA];
    expect(new Set(all).size).toBe(all.length);
  });

  it('a implementação trata cada model da lista de anonimização', () => {
    const impl = readFileSync(
      join(__dirname, 'prisma-account-deletion.repository.ts'),
      'utf8',
    );
    const delegate = (n: string) => n.charAt(0).toLowerCase() + n.slice(1);
    for (const name of ANONYMIZED_OR_DELETED.filter(
      (n) => n !== 'User' && n !== 'Person',
    )) {
      expect(impl).toContain(`tx.${delegate(name)}.`);
    }
    expect(impl).toContain('tx.user.update');
    expect(impl).toContain('tx.person.update');
  });
});
