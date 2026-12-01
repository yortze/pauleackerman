/* =========================================================================
   Espace pro de Paule — médiathèque : toutes les photos et vidéos importées
   depuis l'espace pro, à télécharger une par une en qualité d'origine, ou en
   lot dans un fichier zip préparé par le navigateur (rien ne passe par le
   serveur : les fichiers viennent directement de Cloudinary).
   ========================================================================= */
(function () {
  "use strict";
  var ADM = window.ADM, h = ADM.h, ic = ADM.ic, $$ = ADM.$$;

  function poids(o) {
    o = Number(o) || 0;
    if (o >= 1073741824) return (o / 1073741824).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " Go";
    if (o >= 1048576) return (o / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: o >= 10485760 ? 0 : 1 }) + " Mo";
    return Math.max(1, Math.round(o / 1024)) + " Ko";
  }
  function somme(l) { return l.reduce(function (s, m) { return s + (Number(m.taille) || 0); }, 0); }
  function duree(s) { s = Math.round(Number(s) || 0); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function jour(iso) { return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : ""; }
  function absolue(u) { return /^https?:\/\//.test(u) ? u : location.origin + u; }

  /* ----------------------------------------------------------------------
     Zip préparé dans le navigateur. Sans compression : photos et vidéos le
     sont déjà. Le CRC est calculé au fil de la lecture, sans charger une
     vidéo entière en mémoire. Format zip classique (4 Go au plus).
  ---------------------------------------------------------------------- */
  var TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crcSuite(crc, o) { for (var i = 0; i < o.length; i++) crc = TABLE[(crc ^ o[i]) & 255] ^ (crc >>> 8); return crc; }
  function crc32(blob) {
    if (!blob.stream) return blob.arrayBuffer().then(function (b) { return (crcSuite(0xffffffff, new Uint8Array(b)) ^ 0xffffffff) >>> 0; });
    var lecteur = blob.stream().getReader(), crc = 0xffffffff;
    function lire() { return lecteur.read().then(function (r) { if (r.done) return (crc ^ 0xffffffff) >>> 0; crc = crcSuite(crc, r.value); return lire(); }); }
    return lire();
  }
  /** Date et heure au format MS-DOS des en-têtes zip. */
  function dos(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime()) || d.getFullYear() < 1980) d = new Date();
    return { heure: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), jour: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }
  /** Nom de fichier sûr et unique dans l'archive (« photo.jpg », « photo (2).jpg »…). */
  function nomUnique(nom, pris) {
    var propre = String(nom || "media").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim() || "media";
    var p = propre.lastIndexOf("."), base = p > 0 ? propre.slice(0, p) : propre, ext = p > 0 ? propre.slice(p) : "";
    var essai = propre, n = 1;
    while (pris[essai.toLowerCase()]) { n++; essai = base + " (" + n + ")" + ext; }
    pris[essai.toLowerCase()] = true;
    return essai;
  }
  function ecrire(vue, champs) {
    champs.forEach(function (c) { if (c[2] === 4) vue.setUint32(c[0], c[1] >>> 0, true); else vue.setUint16(c[0], c[1], true); });
    return vue.buffer;
  }
  function annule() { var e = new Error("Téléchargement annulé"); e.name = "AbortError"; return e; }

  /**
   * fichiers : [{ nom, url, date }] → Promise<Blob> (application/zip)
   * surProgres(faits, total, octets) est appelé après chaque fichier.
   */
  ADM.creerZip = function (fichiers, surProgres, signal) {
    var morceaux = [], central = [], decalage = 0, tailleCentral = 0, pris = {}, faits = 0, octets = 0;
    var enc = new TextEncoder();
    function suivant(i) {
      if (i >= fichiers.length) return Promise.resolve();
      if (signal && signal.aborted) return Promise.reject(annule());
      var f = fichiers[i];
      return fetch(f.url, signal ? { signal: signal } : {}).then(function (r) {
        if (!r.ok) throw new Error("« " + f.nom + " » n’a pas pu être récupéré (erreur " + r.status + ")");
        return r.blob();
      }).then(function (blob) {
        return crc32(blob).then(function (crc) {
          var nom = enc.encode(nomUnique(f.nom, pris)), t = dos(f.date);
          if (decalage + 30 + nom.length + blob.size > 0xffffffff) throw new Error("L’archive dépasserait 4 Go : sélectionnez moins de fichiers.");
          morceaux.push(ecrire(new DataView(new ArrayBuffer(30)), [
            [0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, t.heure, 2], [12, t.jour, 2],
            [14, crc, 4], [18, blob.size, 4], [22, blob.size, 4], [26, nom.length, 2], [28, 0, 2],
          ]), nom, blob);
          central.push(ecrire(new DataView(new ArrayBuffer(46)), [
            [0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, t.heure, 2], [14, t.jour, 2],
            [16, crc, 4], [20, blob.size, 4], [24, blob.size, 4], [28, nom.length, 2], [30, 0, 2], [32, 0, 2],
            [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, decalage, 4],
          ]), nom);
          decalage += 30 + nom.length + blob.size;
          tailleCentral += 46 + nom.length;
          faits++;
          octets += blob.size;
          if (surProgres) surProgres(faits, fichiers.length, octets);
          return suivant(i + 1);
        });
      });
    }
    return suivant(0).then(function () {
      var fin = ecrire(new DataView(new ArrayBuffer(22)), [
        [0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, faits, 2], [10, faits, 2], [12, tailleCentral, 4], [16, decalage, 4], [20, 0, 2],
      ]);
      return new Blob(morceaux.concat(central, [fin]), { type: "application/zip" });
    });
  };

  function enregistrer(blob, nom) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  /** Un seul fichier : téléchargement direct, sous son nom d'origine. */
  function telechargerUn(m) {
    var a = document.createElement("a");
    a.href = m.telechargement;
    a.download = m.nom;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function telechargerLot(lot) {
    if (!lot.length) return;
    if (lot.length === 1) { telechargerUn(lot[0]); return; }
    var total = somme(lot);
    if (total > 4080218931) { ADM.toast("Plus de 4 Go : sélectionnez moins de fichiers", "ko"); return; }
    if (total > 524288000 && !confirm("L’archive fera environ " + poids(total) + ". La préparer prend un moment et demande de la place sur cet appareil. Continuer ?")) return;
    var ctrl = window.AbortController ? new AbortController() : null, fini = false;
    var corps = h('<div><p class="muted" style="font-size:13px;margin:12px 0 10px"></p><div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i style="width:0%"></i></div>' +
      '<div class="formfoot" style="margin-top:14px"><button class="btn ghost" type="button">Annuler</button></div></div>');
    var texte = $("p", corps), barre = $(".meter i", corps);
    texte.textContent = "Récupération de " + lot.length + " fichiers (" + poids(total) + ")…";
    var mo = ADM.modale("Préparation de l’archive", corps, { surFermer: function () { if (!fini && ctrl) ctrl.abort(); } });
    $("button", corps).addEventListener("click", function () { mo.fermer(); });
    ADM.creerZip(lot.map(function (m) { return { nom: m.nom, url: m.telechargement, date: m.createdAt }; }), function (faits, n, octets) {
      texte.textContent = faits + " sur " + n + " fichiers · " + poids(octets) + " sur " + poids(total);
      var pct = Math.round((100 * octets) / Math.max(1, total));
      barre.style.width = pct + "%";
      $(".meter", corps).setAttribute("aria-valuenow", pct);
    }, ctrl && ctrl.signal).then(function (blob) {
      fini = true;
      mo.fermer();
      enregistrer(blob, "medias-espace-pro-" + ADM.aujourdhui() + ".zip");
      ADM.toast("Archive prête : " + lot.length + " fichiers");
    }).catch(function (e) {
      fini = true;
      mo.fermer();
      if (e.name !== "AbortError") ADM.toast(e.message, "ko");
    });
  }

  /* ----------------------------------------------------------------------
     La vue
  ---------------------------------------------------------------------- */
  ADM.vue("medias", {
    titre: "Médiathèque",
    sous: "Vos photos et vidéos importées, en qualité d’origine",
    rendu: function (params, panel) {
      api("/api/media").then(function (liste) { dessiner(panel, liste); }).catch(ADM.erreur(panel));
    },
  });

  function dessiner(panel, liste) {
    panel.innerHTML = "";
    if (!liste.length) {
      panel.appendChild(h('<div class="empty">' + ic("images") + "<div>Aucune photo ni vidéo importée pour l’instant. Celles que vous ajoutez dans vos publications, créations ou études de cas apparaîtront ici.</div></div>"));
      return;
    }
    var etat = { filtre: "tout", q: "", choix: {} };
    var barre = h('<div class="toolbar med-barre"><div class="segs"><button data-f="tout" class="on">Tout</button><button data-f="photo">Photos</button><button data-f="video">Vidéos</button></div>' +
      '<input type="search" placeholder="Rechercher un fichier…" aria-label="Rechercher un fichier"><span class="sp"></span><span class="med-resume muted"></span>' +
      '<button class="btn" type="button" data-a="tout"></button><button class="btn primary" type="button" data-a="dl"></button></div>');
    var grille = h('<div class="med-grille"></div>');
    panel.appendChild(barre);
    panel.appendChild(grille);
    var resume = $(".med-resume", barre), bTout = $('[data-a="tout"]', barre), bDl = $('[data-a="dl"]', barre);

    function visibles() {
      return liste.filter(function (m) {
        return (etat.filtre === "tout" || (etat.filtre === "video") === !!m.video) && (!etat.q || String(m.nom).toLowerCase().indexOf(etat.q) !== -1);
      });
    }
    function choisis() { return liste.filter(function (m) { return etat.choix[m._id]; }); }
    function majBarre() {
      var v = visibles(), c = choisis();
      resume.textContent = v.length + " fichier" + (v.length > 1 ? "s" : "") + " · " + poids(somme(v)) + (c.length ? " · " + c.length + " sélectionné" + (c.length > 1 ? "s" : "") : "");
      bDl.innerHTML = ic("download-simple") + "<span></span>";
      $("span", bDl).textContent = c.length ? "Télécharger la sélection (" + c.length + ")" : v.length === 1 ? "Télécharger" : "Tout télécharger (" + v.length + ")";
      bDl.disabled = !c.length && !v.length;
      bTout.textContent = v.length && v.every(function (m) { return etat.choix[m._id]; }) ? "Tout désélectionner" : "Tout sélectionner";
    }
    function carte(m) {
      var c = h('<div class="med-carte"><label class="med-choix"><input type="checkbox"></label><a class="med-vis" target="_blank" rel="noopener"></a>' +
        '<div class="med-info"><b></b><small></small></div><div class="med-acts"><a class="btn sm" data-a="dl">' + ic("download-simple") + "Télécharger</a>" +
        '<button class="icobtn" type="button" data-a="lien" title="Copier le lien public" aria-label="Copier le lien public">' + ic("link-simple") + "</button></div></div>");
      var vis = $(".med-vis", c), coche = $("input", c);
      vis.href = m.original;
      vis.title = "Ouvrir l’original";
      if (m.apercu) {
        var img = h('<img loading="lazy" alt="">');
        img.src = m.apercu;
        img.alt = m.nom;
        vis.appendChild(img);
      } else vis.appendChild(h('<span class="med-vide">' + ic(m.video ? "film-slate" : "image") + "</span>"));
      if (m.video) vis.appendChild(h('<span class="med-badge">' + ic("play") + (m.duree ? duree(m.duree) : "Vidéo") + "</span>"));
      coche.setAttribute("aria-label", "Sélectionner " + m.nom);
      $(".med-info b", c).textContent = m.nom;
      $(".med-info b", c).title = m.nom;
      $(".med-info small", c).textContent = [m.video ? "Vidéo" : "Photo", poids(m.taille), m.largeur && m.hauteur ? m.largeur + "×" + m.hauteur : "", jour(m.createdAt)]
        .filter(Boolean).join(" · ");
      var dl = $('[data-a="dl"]', c);
      dl.href = m.telechargement;
      dl.setAttribute("download", m.nom);
      $('[data-a="lien"]', c).addEventListener("click", function () { ADM.copier(absolue(m.url)); });
      coche.checked = !!etat.choix[m._id];
      c.classList.toggle("on", coche.checked);
      coche.addEventListener("change", function () {
        if (coche.checked) etat.choix[m._id] = true; else delete etat.choix[m._id];
        c.classList.toggle("on", coche.checked);
        majBarre();
      });
      return c;
    }
    function dessinerGrille() {
      grille.innerHTML = "";
      var v = visibles();
      if (!v.length) grille.appendChild(h('<div class="empty" style="grid-column:1/-1">Aucun fichier ne correspond.</div>'));
      v.forEach(function (m) { grille.appendChild(carte(m)); });
      majBarre();
    }

    $$(".segs button", barre).forEach(function (b) {
      b.addEventListener("click", function () {
        etat.filtre = b.dataset.f;
        $$(".segs button", barre).forEach(function (x) { x.classList.toggle("on", x === b); });
        dessinerGrille();
      });
    });
    $("input[type=search]", barre).addEventListener("input", function () { etat.q = this.value.trim().toLowerCase(); dessinerGrille(); });
    bTout.addEventListener("click", function () {
      var v = visibles(), tous = v.length && v.every(function (m) { return etat.choix[m._id]; });
      v.forEach(function (m) { if (tous) delete etat.choix[m._id]; else etat.choix[m._id] = true; });
      dessinerGrille();
    });
    bDl.addEventListener("click", function () {
      var c = choisis();
      telechargerLot(c.length ? c : visibles());
    });
    dessinerGrille();
  }
})();
