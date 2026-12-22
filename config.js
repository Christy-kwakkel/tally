// Fill these in to turn on sync between devices and the Google Calendar agenda.
// Both values come from your Supabase project: Project Settings -> API.
// The publishable key is meant to be public; your data is protected by the row-level
// security rules in schema.sql.
window.TALLY_CONFIG = {
  supabaseUrl: 'https://dkegglnwypsgecyqlqpn.supabase.co',
  supabaseAnonKey: 'sb_publishable_tG4JriYgC0nmBPvnxtazgw_4kGh3URR',
  // Name of the Supabase Edge Function that sends reminders (see remind-function.ts).
  remindFunction: 'smooth-endpoiremindnt',
};
