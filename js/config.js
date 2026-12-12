/* Synako Pharmacy — business details and rules.
   This one file feeds the whole site AND the server (which uses it to price orders),
   so change details here only. Leave a value as "" if you don't have it yet: the site
   hides anything empty, and the Pharmacist Desk lists what's still missing. */
(function (root) {
  "use strict";
  root.SYNAKO_CONFIG = {
    site: {
      url: "https://synakopharm.vercel.app", // change to your domain when it's connected (no trailing slash)
      locale: "en-NG",            // language and region for dates and numbers (BCP 47)
      currency: "NGN",            // ISO 4217 currency code
      country: "NG",              // ISO 3166 country you sell in
      timezone: "Africa/Lagos"
    },
    business: {
      name: "Synako Pharmacy",
      companyName: "Synako Pharmaceutical LTD", // registered company name
      rcNumber: "",               // CAC RC number
      address: "41 Broad Street", // street address of the pharmacy
      city: "Okitipupa",
      state: "Ondo State",
      phone: "0805 555 9290",     // pharmacist line (shown in the top bar and on receipts)
      phone2: "+44 7928 085848",  // second line, shown on the contact page and in the footer; "" to hide
      whatsapp: "+44 7928 085848", // WhatsApp number for orders. TEST: Tobe's UK number while WhatsApp ordering is tried out; replace with the Nigerian ordering number (e.g. "0803 000 0000") before launch. Write a non-Nigerian number with its + country code; a number starting 0 is read as Nigerian
      whatsappCommunity: "https://chat.whatsapp.com/KLOuaFk8tSWB2tZXHcrHex", // invite link to the Synako WhatsApp Community (announcements); "" to hide
      email: "thetobem@gmail.com", // shown to customers and used as the reply-to address on order emails
      instagram: "",              // full URL
      facebook: ""                // full URL
    },
    licences: {
      pcnPremises: "GB-7845-CY2324", // PCN premises certificate number (update when the certificate is renewed)
      pcnEPharmacy: "",           // PCN e-pharmacy licence number
      superintendentName: "",     // e.g. "Pharm. A. B. Surname"
      superintendentPcnReg: "",   // superintendent's PCN registration number
      ropseImage: "",             // path to the PCN ROPSE emblem, e.g. "assets/ropse.png"
      ropseLink: ""               // the PCN register link the emblem points to
    },
    hours: {
      label: "Mon–Sat 7:30am–6:00pm",
      // 0 = Sunday … 6 = Saturday, times in 24h Nigeria time (WAT)
      open: { 1: ["07:30", "18:00"], 2: ["07:30", "18:00"], 3: ["07:30", "18:00"], 4: ["07:30", "18:00"], 5: ["07:30", "18:00"], 6: ["07:30", "18:00"] },
      timezone: "Africa/Lagos"
    },
    delivery: {
      sameDayCutoff: "14:00",     // same-day delivery for orders placed before this time
      expressMinutes: 30,         // home delivery time for express orders
      nextDayThreshold: 0,        // ₦ — orders ABOVE this are delivered the next day only; 0 = no limit
      fees: {                     // ₦ — set your real fees
        express: 3000,
        sameDay: 2500,
        nextDay: 4500,            // next day to the far north of the local states (Owo, Akoko, Ikare); nearer towns pay less, see nextDayZones
        otherStates: 6000         // other states, 2–4 working days (interstate courier plus last-mile delivery)
      },
      /* Next-day fee by distance from the pharmacy in Okitipupa to the delivery town (2026 costs: petrol about ₦1,550–1,600 a litre).
         A customer's City / LGA is matched to these towns in order; anywhere else in the local states pays fees.nextDay. */
      nextDayZones: [
        { name: "Okitipupa and its LGA", fee: 1500, towns: ["Okitipupa", "Igbotako", "Ode-Aye", "Erinje", "Ilutitun", "Iju-Odo", "Ayeka"] },
        { name: "Nearby towns", fee: 2500, towns: ["Irele", "Ajagba", "Ode-Irele", "Omi", "Igbokoda", "Ilaje", "Mahin", "Ugbo", "Igbekebo", "Ese-Odo", "Kiribo", "Ore", "Odigbo", "Agbabu", "Sabomi"] },
        { name: "Central Ondo", fee: 3500, towns: ["Ondo", "Akure", "Idanre", "Ile-Oluji", "Oke-Igbo", "Ifon", "Igbara-Oke", "Ilara-Mokin", "Iju", "Itaogbolu", "Ifedore", "Bolorunduro"] }
      ],
      freeDeliveryOver: 0,        // ₦ — free same-day / next-day delivery in local states for baskets this size or more; 0 = off
      expressArea: "Okitipupa",   // where 30-minute delivery applies, in words shown to customers
      expressCities: ["Okitipupa"], // towns that get 30-minute delivery (matched to the customer's City / LGA); [] = every local town
      localStates: ["Ondo"]       // states that get same-day and next-day delivery; others get 2–4 working days. [] = all
    },
    /* Promo codes, checked on the server. Example (remove the // to switch it on):
       WELCOME10: { percent: 10, minSpend: 5000, expires: "2026-12-31", label: "10% off your first order" },
       ONDOFREE:  { freeDelivery: true, minSpend: 10000, label: "Free delivery" }, */
    promos: {
      // WELCOME10: { percent: 10, minSpend: 5000, expires: "2026-12-31", label: "10% off your first order" },
    },
    /* Seasonal offers shown on the website. Times are Nigeria time (+01:00). Each one hides itself after it ends.
       sale: percent off every pack in the listed departments, charged by the server too (online only, not the till).
             Only general retail is ever discounted: medicines are never on sale, even if listed here.
             starts "" = from when it goes live. Set sale: null to switch it off.
       bpDay: a free in-store health event, shown on the home page until the day ends. Set bpDay: null to remove it. */
    offers: {
      sale: {
        name: "Christmas & New Year sale",
        percent: 15,
        depts: ["provisions", "personal-care", "wines"],
        starts: "",
        ends: "2027-01-06T23:59:59+01:00"
      },
      bpDay: {
        name: "Free BP-check Day",
        date: "2027-01-10",       // Sunday: a special opening for the day (the pharmacy is usually closed on Sundays)
        from: "07:30", to: "18:00", // hours for the day, 24h Nigeria time. Change these to the special opening hours
        gift: 5000                // ₦ value of the free gift pack for each person checked
      }
    },
    orders: {
      paused: "",                 // to stop online orders for a while, write the reason here, e.g. "We're closed for the public holiday and back on Tuesday." Leave "" to take orders.
      maxOnlineTotal: 10000000,   // ₦ — larger orders are asked to request a trade quote instead of paying online
      maxLines: 60,               // most different products in one order
      remindUnpaidAfterHours: 2,  // one reminder (email, and SMS if set up) to finish paying; 0 = no reminders
      cancelUnpaidAfterHours: 48  // unpaid orders are cancelled after this long, keeping the desk tidy; 0 = never
    },
    supply: {
      // Wholesalers you buy from regularly. They appear under Supply → Wholesalers on the Pharmacist Desk
      // until staff first save a change there (after that, the desk's list is used). Example:
      // { name: "Example Pharma Distributors Ltd", contact: "Mr Ade", phone: "0803 000 0000", whatsapp: "", email: "orders@example.com", leadDays: 3, notes: "Antibiotics, analgesics" }
      suppliers: [
        { name: "Tuyil Pharmaceuticals LTD", contact: "Tuyil Pharma", phone: "0807 876 5654", whatsapp: "0807 876 5654", email: "tuyilpharma@gmail.com", leadDays: 5, notes: "Usually delivers in 4–5 working days." },
        { name: "Emzor Pharmaceutical LTD", contact: "Emzor Pharma", phone: "0807 876 5609", whatsapp: "0807 876 5609", email: "emzorpharma@gmail.com", leadDays: 5, notes: "Company and branded products. Usually delivers in 4–5 working days." },
        { name: "Apacco Pharmaceuticals LTD", contact: "Apacco Pharma", phone: "0807 876 5644", whatsapp: "0807 876 5644", email: "apaccopharma@gmail.com", leadDays: 5, notes: "Company and branded products. Usually delivers in 4–5 working days." },
        { name: "M & B", contact: "Maryer & Barker", phone: "0807 876 5651", whatsapp: "0807 876 5651", email: "mayerbarker@gmail.com", leadDays: 5, notes: "Company and branded products. Usually delivers in 4–5 working days." },
        { name: "Vitabiotics", contact: "VitaBio", phone: "0807 876 5657", whatsapp: "0807 876 5657", email: "vitabio@gmail.com", leadDays: 5, notes: "Company and branded products. Usually delivers in 4–5 working days." },
        { name: "Therapeutic Pharmaceuticals LTD", contact: "Therapeutic Pharma", phone: "0807 876 5611", whatsapp: "0807 876 5611", email: "therapeuticpharma@gmail.com", leadDays: 5, notes: "Branded products. Usually delivers in 4–5 working days." },
        // Email left empty: the list gave Emzor's address (emzorpharma@gmail.com) for this company too
        { name: "Unique Global LTD (UG LTD)", contact: "Unique Pharma", phone: "0807 876 5606", whatsapp: "0807 876 5606", email: "", leadDays: 5, notes: "Branded products. Usually delivers in 4–5 working days. Email address to confirm." }
      ]
    },
    sms: {
      // Texts to customers, sent only once TERMII_API_KEY is added in the hosting settings (each text costs a few naira).
      // Remove any you don't want: paid (with the delivery code), approve, info, reject, packed, dispatched, delivered, reminder
      events: ["paid", "approve", "info", "reject", "packed", "dispatched", "delivered", "reminder"],
      // Texts to the shop's own phone (STAFF_SMS in the hosting settings): paid orders and prescriptions always;
      // with true, also every other new order the moment it's placed. A UK or other non-Nigerian number needs its + code
      staffEveryOrder: true
    },
    wholesale: {
      minTradeOrder: 100000,      // ₦ — smallest order for a trade quote; set to 0 for none
      note: "Pharmacies, patent medicine stores, hospitals, clinics, schools, hotels, supermarkets and event planners are welcome."
    },
    consultation: {
      freeMinutes: 5,             // free pharmacist chat up to this many minutes
      fee: null                   // ₦ for a booked consultation; null = "confirmed when we call"
    },
    payments: {
      provider: "Paystack",
      currency: "NGN"
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
