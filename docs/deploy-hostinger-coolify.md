# Hostinger VPS + Coolify પર Forma Studio live કરવું

આ guide Forma Studio ને તમારા પોતાના domain (ઉદાહરણ: `app.તમારુંડોમેન.com`) પર HTTPS સાથે ચલાવવા માટે છે. તમારા કમ્પ્યુટર પર Docker હોવું જરૂરી નથી: image server પર જ બને છે.

## 1. VPS લો

- Hostinger માં VPS plan લો: ઓછામાં ઓછું 4 GB RAM (KVM 1 કે તેનાથી ઉપર). ઘણી client apps માટે 8 GB વધુ સારું.
- Operating system માં **Application → Ubuntu 24.04 with Coolify** પસંદ કરો.
- VPS તૈયાર થાય એટલે hPanel માં તેનો **IP address** નોંધી લો.

## 2. Domain ને VPS સાથે જોડો

Domain જ્યાંથી લીધું હોય ત્યાં (Hostinger hPanel → Domains → DNS / Nameservers) આ records ઉમેરો:

| Type | Name   | Value (points to) |
| ---- | ------ | ----------------- |
| A    | `app`  | VPS નો IP         |
| A    | `cool` | VPS નો IP         |

- `app.તમારુંડોમેન.com` પર Forma ચાલશે.
- `cool.તમારુંડોમેન.com` પર Coolify નું panel (વૈકલ્પિક, પણ HTTPS માટે સારું).
- DNS ફેલાતાં 5 મિનિટથી થોડા કલાક લાગી શકે.

## 3. Coolify ખોલો

1. Browser માં `http://VPS-IP:8000` ખોલો અને admin account બનાવો (મજબૂત password).
2. Server માટે **Localhost** પસંદ કરો.
3. (ભલામણ) Settings → Instance's Domain માં `https://cool.તમારુંડોમેન.com` નાખો, જેથી panel પણ HTTPS પર ખૂલે.

## 4. GitHub repo જોડો

Repo private હોય તો: Coolify → **Sources → + Add → GitHub App** અને ત્યાંથી તમારું repo `Lakshit-Desai23/Daynamic-enterprise-system` પસંદ કરો. Public હોય તો આ પગલું છોડી શકાય.

> Deploy પહેલાં તમારા PC માંથી `git push` કરી લેજો: Coolify GitHub પરનો code જ deploy કરે છે.

## 5. App બનાવો

Coolify → **Projects → + Add → Production → + Add New Resource → Private Repository (with GitHub App)** (અથવા Public Repository):

- Repository: તમારું repo, Branch: `main`
- **Build Pack: Dockerfile** (repo ના root માં `Dockerfile` છે)
- **Ports Exposes: `4317`**
- **Domains: `https://app.તમારુંડોમેન.com`** (https સાથે લખો; Coolify SSL certificate જાતે લઈ લેશે)

### Environment Variables

| Name                | Value                              | કેમ                                                     |
| ------------------- | ---------------------------------- | ------------------------------------------------------- |
| `FORMA_PUBLIC_URL`  | `https://app.તમારુંડોમેન.com`      | જરૂરી. App ફક્ત આ address પર જવાબ આપે છે.               |
| `FORMA_SETUP_CODE`  | તમારો પોતાનો લાંબો code (વૈકલ્પિક) | પહેલું owner account બનાવવા માટે. ન આપો તો log માં આવે. |
| `FORMA_BACKUP_KEEP` | `14` (વૈકલ્પિક)                    | રોજના કેટલા backups રાખવા.                              |

એકથી વધુ domains હોય તો comma થી: `https://app.a.com,https://crm.b.com`.

### Persistent Storage (ખૂબ જરૂરી)

**Configuration → Persistent Storage → + Add → Volume Mount**

- Destination Path: **`/data`**

આ વગર દરેક નવા deploy વખતે બધો data (users, apps, records, uploads, backups) ખોવાઈ જાય.

### Consistent Container Name (જરૂરી)

**Configuration → Advanced → Consistent Container Name: ON**

Forma એક સમયે એક જ copy માં data લખે છે. આ setting થી update વખતે Coolify જૂની copy બંધ કરીને નવી શરૂ કરે છે (થોડી સેકન્ડ downtime). આ બંધ હશે તો નવી copy શરૂ નહીં થાય અને log માં આ જ વાત લખેલી આવશે.

પછી **Deploy** દબાવો.

## 6. પહેલું owner account

1. Deploy પૂરું થાય એટલે Coolify → app → **Logs** ખોલો. ત્યાં આવી લાઇન હશે:
   `First start: create the owner account at https://app... with setup code 429D7628EA7C`
2. `https://app.તમારુંડોમેન.com` ખોલો, setup code, નામ, email અને password નાખીને owner account બનાવો.

Setup code એટલા માટે છે કે તમારા પહેલાં બીજું કોઈ નવી installation પર કબજો ન કરી શકે. એક વાર account બને પછી code ની જરૂર નથી.

## 7. Local data server પર લઈ જવો (વૈકલ્પિક)

તમારા PC પરની apps અને records server પર જોઈતા હોય તો:

1. PC પર Forma બંધ કરો.
2. `data` folder (studio.sqlite, connector-vault.key, વગેરે) ને zip કરો.
3. Coolify માં app **Stop** કરો, પછી VPS ના terminal (Coolify → Servers → Terminal) માંથી volume માં files મૂકો. Volume નું નામ Persistent Storage પેજ પર દેખાય છે.
4. App ફરી **Start** કરો.

આ પગલું કરો ત્યારે મને કહેજો, હું ચોક્કસ commands તૈયાર કરી આપીશ.

## 8. Update કેવી રીતે કરવું

1. PC પર કામ કરો અને `git push` કરો.
2. Coolify → app → **Redeploy** (અથવા Webhooks માં auto-deploy ચાલુ કરો).

Data `/data` volume માં રહે છે, એટલે update માં data જતો નથી.

## 9. Backups

- Forma રોજ `/data/backups/daily` માં backup લે છે (છેલ્લા 14).
- આ backups એ જ server પર છે. Server જ બગડે તો કામ ન આવે, એટલે **Coolify → Persistent Storage → Scheduled backups** થી volume નો backup S3/બીજી જગ્યાએ પણ રાખો, અથવા Hostinger ના VPS weekly backups ચાલુ રાખો.

## 10. Client app ને અલગ server/domain પર

Studio માંથી export કરેલી દરેક client app માં પણ `Dockerfile` આવે છે (port `4318`). એ જ રીતે Coolify માં નવું resource બનાવો: Ports Exposes `4318`, `/data` volume, `FORMA_PUBLIC_URL=https://crm.ક્લાયન્ટડોમેન.com`, અને Consistent Container Name ON.

મોટા ભાગના ગ્રાહકો માટે અલગ deploy ની જરૂર નથી: Studio નું client portal (`app.તમારુંડોમેન.com`) પરથી જ દરેક ગ્રાહક પોતાની app વાપરી શકે છે.

## મુશ્કેલી આવે તો

| દેખાય છે                                              | ઉકેલ                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `This address is not set up for this app.`            | `FORMA_PUBLIC_URL` બરાબર domain સાથે (https સાથે) નાખો અને Redeploy કરો.                                |
| `Cross-origin requests are blocked.`                  | Browser માં https વાળું address ખોલો, અને `FORMA_PUBLIC_URL` માં પણ https હોય.                          |
| `Another copy of this app is still using its data...` | Consistent Container Name ON કરો અને Redeploy કરો.                                                      |
| નવા deploy પછી બધું ખાલી                              | Persistent Storage `/data` ઉમેર્યું નથી. ઉમેરો; અગાઉનો data પાછો નહીં આવે, રોજના backup થી restore કરો. |
| Login વારંવાર નીકળી જાય                               | Site `https://` પર ખોલો: cookie ફક્ત HTTPS પર ચાલે છે.                                                  |
