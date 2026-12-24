/**
 * The words an error message may keep on its way to the error tracker
 * (scrub.ts). Everything else becomes "…". A list of what is allowed, because
 * no pattern recognises a guest's name in a sentence.
 *
 * Add a word when a report turns out to be unreadable without it. Never one
 * that is also a first or last name or a place.
 */
const list = (text: string) => new Set(text.split(/\s+/).filter(Boolean));

/** Kept in lower case. */
export const WORDS = list(`
  a able abort aborted about above accept accepted access account action activity actually add added address after again
  against ago all allow allowed already also always an and annul another answer answered any api app apple application
  apply archive are area argument arguments array as async at attempt attempts audit auth authentication authorization
  away back backup bad balance base be because been before begin being below between bigint billing binary block
  blocked body boolean booking bookings both boundary brand broken bucket buffer build built but by bytes cache call
  callback called can cancel cancelled cannot card carry cast catalogue catch category certificate change changed
  channel character characters charge check checking checkout child choice chunk circular claim class clear client
  clock clone close closed closing code codes collation column columns command commit compile complete concurrent
  condition config configuration configured conflict confirmation connect connected connecting connection connections
  constraint construct constructor contain contains content context convert converting cookie copy could count counting
  create created creating credential credentials credit cron current currently cursor customer cyclic daily data
  database date day days deadlock decode decrypt decryption default define defined delete deleted deliver delivery
  denied dependency deprecated descriptor destination destroyed detail detected device did differ different digest
  directory disabled disconnected dispatch dispute division dns do does domain done down drain due duplicate during
  dynamic each element email empty enabled encode encoding encrypt end ended endpoint ended entity entries entry enough
  env environment error errors evaluate event events exceed exceeded exceeds except exception exclusion execute
  execution exist existing exists exit expected expired explicit expression extension extra factor fail failed failing
  failure fetch field fields file files final find finished first fixed flush for forbidden foreign format found frame
  free from full function functions gave generate generated get given gives global goes going gone google got group
  guest guests had handle handler handshake has hash have header headers heap held help helpdesk history host hour
  hours http id identifier if ignored image import impersonate in inactive incoming incompatible incomplete incorrect
  index infinite initialization initialize input insert inside instance instead insufficient integer interface internal
  interrupted into invalid invitation invite invoice ip is issue it item items iterable iterator its itself job join
  json keep key keys kind known lacks large last layout ledger length less level library limit line link linked links
  list listen load loading local locale lock locked log login logo long lookup loop lost loyalty made magic mail
  mailbox mails malformed manifest many map match matching maximum member memory menu message metadata method middleware
  minimum minute minutes misconfigured mismatch missing mode model module modules more most must name named names native
  negative nested network never new next no node non none not nothing notice notification null number numeric oauth
  object objects occurred of off offset old on once one online only open opening operand operation operator option
  options or order organisation origin other out outbox output outside over overflow own pack package page parameter
  parameters parent parse parser parsing part partition pass password path pattern payload payment peer pending
  permission permitted phase plan platform point pointer policy pool port position possible prefix prepare prepared
  previous price primary private privileges process product programme promise properties property protocol provided
  provider proxy prune public push query queue quota range rate reached read readable reading ready realtime reason
  received recipient recipients reconcile record recorded recursion redirect reference referenced references refund
  refused regex rejected rejection relation release remember reminder reminders remote remove removed render rendered
  rendering repeated replaced replay request requested require required requires reservation reservations reserved
  reset resolve resolved resource response rest restaurant restaurants result resume retention retire retry return
  returned returns revoked role rollback root route router row rows run running runtime safe same save saved scheduled
  schema scope script search second seconds secret section secure security seed select self send sender sending sent
  separator sequence serialization serialize server service session set sets setting settings settle several shared
  short should shutdown sign signature signup size skip slot slow slug snapshot so socket some something source space
  specified stack staff stage stale start started state statement static status still stop stopped storage store stored
  stream string strings stripe structure subscriber subscription success such support supported switch symbol sync
  syntax system table tables tag target task team template temporarily temporary terminated test text than that the
  their them then there these they this those thread through ticket time timed timeout timer times timestamp to token
  tokens too tool transaction transform transport tried tries trigger try trying turn two type types unable
  unauthorized unavailable unconfirmed undefined under unexpected unhandled unique unit unknown unreachable unreadable
  unresolved unsafe unsupported until unverified up update updated updating upload uploads upstream use used user users
  using utf valid validation value values variable variant verification verified verify version view violates violation
  void wait waiting wallet was webhook webhooks week were when where whether which while whose window with within without
  worker world write writing written wrong yet you your zero zip zone
  gethostbyname getaddrinfo querySrv queryA jsonb uuid varchar bigserial
`);

/** Kept with a capital: how messages of libraries and our own begin. */
export const CAPITALISED = list(`
  A An Access All Already An Argument Array Assignment At Authentication Aborted Body Cannot Can Certificate Client
  Command Connection Could Critical Database Date Do Error Every Exceeded Expected Expiration Failed Failure Forbidden
  Function Got Hydration If Illegal In Incorrect Input Insufficient Internal Invalid Invariant It JSON Key Loading
  Maximum Message Method Minified Missing Module Must Network No Not Nothing Number Object One Only Operation Out
  Parameter Payment Permission Please Private Promise Property Query Rate React Reduce Request Required Resource
  Response Route Rendered Script Server Socket Something State Stream String Stripe Symbol System Table Text The There
  This Timeout Token Too Transaction Trying Type URL Unable Unauthorized Unexpected Unhandled Unknown Unsupported
  Unterminated Update Upload User Value Webhook Worker You Zammad Next Node Postgres Google Apple Firebase PostgreSQL
  Wallet Message-ID SELECT INSERT UPDATE DELETE NULL
  API CSV DNS GET HTML HTTP HTTPS ID IP JWT PDF POST PUT PATCH SMTP SQL SSL TCP TLS URI UTC UTF UUID VAPID XML APNs FCM
  STRIPE_WEBHOOK_SECRET STRIPE_SECRET_KEY AUTH_SECRET TWO_FACTOR_KEY DATABASE_URL CRON_SECRET BILLING_ALERT_EMAIL
  Symbol.iterator Symbol.asyncIterator Object.defineProperty
`);

/** Error codes of Node, the database driver and the mailer. */
export const CODES = list(`
  EACCES EADDRINUSE EADDRNOTAVAIL EAI_AGAIN EBADF EBUSY ECANCELED ECONNABORTED ECONNREFUSED ECONNRESET EEXIST EFAULT
  EFBIG EHOSTDOWN EHOSTUNREACH EINVAL EIO EISDIR EMFILE EMSGSIZE ENETDOWN ENETUNREACH ENFILE ENOENT ENOMEM ENOSPC
  ENOTCONN ENOTDIR ENOTEMPTY ENOTFOUND EPERM EPIPE EPROTO EROFS ETIMEDOUT EXDEV
  EAUTH ECONNECTION EDNS EENVELOPE EMESSAGE ESOCKET ESTREAM ETLS ENOAUTH EOAUTH2 EPROTOCOL
  CONNECT_TIMEOUT CONNECTION_CLOSED CONNECTION_DESTROYED CONNECTION_ENDED NOT_TAGGED_CALL UNSAFE_TRANSACTION
  UNDEFINED_VALUE MAX_PARAMETERS_EXCEEDED SASL_SIGNATURE_MISMATCH AUTH_TYPE_NOT_IMPLEMENTED
  MODULE_NOT_FOUND CERT_HAS_EXPIRED DEPTH_ZERO_SELF_SIGNED_CERT SELF_SIGNED_CERT_IN_CHAIN
  UNABLE_TO_VERIFY_LEAF_SIGNATURE UNABLE_TO_GET_ISSUER_CERT_LOCALLY
`);
