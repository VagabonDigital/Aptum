/* ── CONSTANTS ──────────────────────────────────────────── */
    const MODULES = [
      { name: 'Client Call Confidence', url: '../modules/client-call-confidence/' },
      { name: 'Discovery Call Foundations', url: '../modules/discovery-call-foundations/' },
      { name: 'Explaining Value Clearly', url: '../modules/explaining-value-clearly/' },
      { name: 'Objection Handling', url: '../modules/objection-handling/' },
      { name: 'Follow-Up and Next Steps', url: '../modules/follow-up-and-next-steps/' },
      { name: 'Small Talk to Business', url: '../modules/small-talk-to-business/' },
      { name: 'Meeting Participation', url: '../modules/meeting-participation/' },
      { name: 'Presentation and Q&A Structure', url: '../modules/presentation-and-qa-structure/' },
      { name: 'Sales Interview Prep', url: '../modules/sales-interview-prep/' },
      { name: 'Fluency Under Pressure', url: '../modules/fluency-under-pressure/' },
      { name: 'Negotiation and Difficult Conversations', url: '../modules/negotiation-and-difficult-conversations/' },
      { name: 'Rapport and Professional Tone', url: '../modules/rapport-and-professional-tone/' },
      { name: 'Sounding Senior and In Control', url: '../modules/sounding-senior-and-in-control/' },
      { name: 'Cross-Cultural Business Communication', url: '../modules/cross-cultural-business-communication/' },
    ];

    const NOTE_TEMPLATE = `📜 Lesson Note
Module:
Current section:
Real work scenario:

Key insight:

Useful expressions / upgrades:

Repeated pattern noticed:

Next starting point:

Full summary:
`;

    /* ── STATE ──────────────────────────────────────────────── */
    let state = {students:[],settings:{heroImageUrl:'',heroImageEnabled:false}};
    let currentStudentId = null, isMobile = false, saveDebounceTimer = null;
    let syncState = 'connecting', crmAuth, crmClient, stateSync, ownerId, ready=false, gateBusy=false;
    let generation=0, confirmedGeneration=0, saveRunning=false, saveBlocked=false, lastSaveError=null;
    const drafts = new Map();
    function pendingWrites(){return generation!==confirmedGeneration||saveRunning;}
    function editorDirty(){
      const s=getStudent(currentStudentId);
      if(!s)return false;
      return (document.getElementById('pinnedEditWrap').classList.contains('visible') && document.getElementById('pinnedNote').value!==s.pinnedNote)
        || (document.getElementById('coachingProfileEditWrap').classList.contains('visible') && document.getElementById('coachingProfile').value!==s.coachingProfile)
        || (document.getElementById('noteEditModal').classList.contains('open') && document.getElementById('editNoteBody').value!==((s.notes||[]).find(n=>n.id===document.getElementById('editNoteId').value)?.body||''));
    }
    function unsaved(){return pendingWrites()||editorDirty();}
    function activeDraft(id){const d=drafts.get(id);return d&&!d.submitted&&d.body.trim()?d:null;}
    function hasActiveDrafts(){return [...drafts.keys()].some(id=>!!activeDraft(id));}
    window.addEventListener('beforeunload',event=>{if(unsaved()){event.preventDefault();event.returnValue='';}});
    window.addEventListener('offline',()=>{if(pendingWrites())setSyncState('failed','Offline · not saved');});
    window.addEventListener('online',()=>{if(ready&&pendingWrites()&&lastSaveError?.code!=='conflict')retrySave();});

    /* ── MOBILE DETECTION ───────────────────────────────────── */
    function detectMobile() {
      isMobile = window.innerWidth <= 768 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
      document.querySelectorAll('[data-desktop-only]').forEach(el => {
        el.style.display = isMobile ? 'none' : '';
      });
      // Show/hide edit controls
      const editEls = document.querySelectorAll('.edit-only');
      editEls.forEach(el => el.style.display = isMobile ? 'none' : '');
      if (isMobile) {
        document.getElementById('addStudentBtn').style.display = 'none';
        disableEditFields();
      } else {
        document.getElementById('addStudentBtn').style.display = '';
        enableEditFields();
      }
    }

    function disableEditFields() {
      document.querySelectorAll('.panel-input, .panel-select, .note-textarea').forEach(el => {
        el.setAttribute('readonly', '');
        el.setAttribute('disabled', '');
      });
      // selects only support disabled
      document.querySelectorAll('.panel-select').forEach(el => el.setAttribute('disabled', ''));
      const addCard = document.getElementById('addNoteCard');
      if (addCard) addCard.style.display = 'none';
      const deleteBtn = document.getElementById('deleteStudentBtn');
      if (deleteBtn) deleteBtn.style.display = 'none';
      const setNextBtn = document.getElementById('setNextLessonBtn');
      if (setNextBtn) setNextBtn.style.display = 'none';
      const editPinnedBtn = document.getElementById('editPinnedBtn');
      if (editPinnedBtn) editPinnedBtn.style.display = 'none';
      const editCoachingProfileBtn = document.getElementById('editCoachingProfileBtn');
      if (editCoachingProfileBtn) editCoachingProfileBtn.style.display = 'none';
      document.querySelectorAll('.note-card-actions button').forEach(b => b.style.display = 'none');
    }

    function enableEditFields() {
      document.querySelectorAll('.panel-input, .panel-select, .note-textarea').forEach(el => {
        el.removeAttribute('readonly');
        el.removeAttribute('disabled');
      });
      const addCard = document.getElementById('addNoteCard');
      if (addCard) addCard.style.display = '';
      const deleteBtn = document.getElementById('deleteStudentBtn');
      if (deleteBtn) deleteBtn.style.display = '';
      const setNextBtn = document.getElementById('setNextLessonBtn');
      if (setNextBtn) setNextBtn.style.display = '';
      const editPinnedBtn = document.getElementById('editPinnedBtn');
      if (editPinnedBtn) editPinnedBtn.style.display = '';
      const editCoachingProfileBtn = document.getElementById('editCoachingProfileBtn');
      if (editCoachingProfileBtn) editCoachingProfileBtn.style.display = '';
    }

    /* ── DATA PERSISTENCE ───────────────────────────────────── */
    function idleStatus(){
      setSyncState('saved',hasActiveDrafts()?'Cloud saved · lesson draft':undefined);
    }
    function scheduleSave(delay=0){
      if(!ready||isMobile)return;
      generation++;
      clearTimeout(saveDebounceTimer);
      if(saveBlocked)return;
      setSyncState('saving');
      saveDebounceTimer=setTimeout(drainSaves,delay);
    }
    function saveData(){
      scheduleSave(0);
      renderNextUpCard();
    }
    function debounceSave(){
      if(!ready||isMobile)return;
      if(currentStudentId)readFieldsIntoStudent();
      scheduleSave(500);
    }
    function save(){
      if(!ready||isMobile)return;
      if(currentStudentId)readFieldsIntoStudent();
      saveData();
    }
    async function drainSaves(){
      if(!ready||saveRunning||saveBlocked||generation===confirmedGeneration)return;
      clearTimeout(saveDebounceTimer);
      saveRunning=true;
      setSyncState('saving');
      try{
        while(ready&&generation!==confirmedGeneration){
          const version=generation, snapshot=JSON.parse(JSON.stringify({...state,drafts:Object.fromEntries(drafts)}));
          await stateSync.persist(snapshot);
          confirmedGeneration=version;
        }
        lastSaveError=null;
        document.getElementById('crmRecoveryNotice').hidden=true;
      }catch(e){
        lastSaveError=e;saveBlocked=true;
        setSyncState('failed',e.code==='conflict'?'Conflict · not saved':navigator.onLine?'Save failed · not saved':'Offline · not saved');
        document.getElementById('crmRecoveryText').textContent=e.code==='conflict'?'A record changed elsewhere. Your changes are still in this tab; download an emergency copy before reloading. Do not overwrite newer data.':'Changes have not been fully saved. Keep this tab open and retry, or download an emergency copy.';
        document.getElementById('crmRecoveryNotice').hidden=false;
      }finally{
        saveRunning=false;
        if(!saveBlocked&&ready&&generation===confirmedGeneration)idleStatus();
      }
    }
    function retrySave(){
      if(!ready||saveRunning)return;
      if(lastSaveError?.code==='conflict'){showToast('Conflict: preserve your changes before reloading.','warning');return;}
      if(generation===confirmedGeneration){idleStatus();return;}
      saveBlocked=false;drainSaves();
    }

    function readFieldsIntoStudent() {
      const s = getStudent(currentStudentId);
      if (!s) return;
      s.name = document.getElementById('fieldName').value;
      s.status = document.getElementById('fieldStatus').value;
      const moduleValue = document.getElementById('fieldModule').value.trim();
      if(!moduleValue || MODULES.some(m=>m.name===moduleValue)) s.module=moduleValue;
      s.section = document.getElementById('fieldSection').value;
      // pinnedNote is saved only via savePinnedNote() — not autosaved here
    }

    /* ── PINNED NOTE — SAFE READ/EDIT MODE ─────────────────── */
    let pinnedNoteBeforeEdit = '';

    function renderPinnedReadView(text) {
      const view = document.getElementById('pinnedReadView');
      if (!text || !text.trim()) {
        view.textContent = 'No profile note yet. Click “Edit Profile Note” to add one.';
        view.classList.add('empty-hint');
      } else {
        view.textContent = text; // white-space:pre-wrap preserves line breaks + emojis
        view.classList.remove('empty-hint');
      }
    }

    function startEditPinned() {
      if (isMobile) return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      pinnedNoteBeforeEdit = s.pinnedNote || '';
      document.getElementById('pinnedNote').value = pinnedNoteBeforeEdit;
      document.getElementById('pinnedReadView').style.display = 'none';
      document.getElementById('pinnedEditWrap').classList.add('visible');
      document.getElementById('editPinnedBtn').style.display = 'none';
      document.getElementById('pinnedNote').focus();
    }

    function savePinnedNote() {
      const s = getStudent(currentStudentId);
      if (!s) return;
      const newText = document.getElementById('pinnedNote').value;
      // Keep a backup of the previous note before overwriting
      if (pinnedNoteBeforeEdit && pinnedNoteBeforeEdit !== newText) {
        if (!s.pinnedNoteBackups) s.pinnedNoteBackups = [];
        s.pinnedNoteBackups.unshift({ savedAt: new Date().toISOString(), text: pinnedNoteBeforeEdit });
        if (s.pinnedNoteBackups.length > 5) s.pinnedNoteBackups.length = 5;
      }
      s.pinnedNote = newText;
      saveData(false);
      renderPinnedReadView(newText);
      exitPinnedEditMode();

    }

    function cancelEditPinned() {
      renderPinnedReadView(pinnedNoteBeforeEdit);
      exitPinnedEditMode();
    }

    function exitPinnedEditMode() {
      document.getElementById('pinnedReadView').style.display = '';
      document.getElementById('pinnedEditWrap').classList.remove('visible');
      if (!isMobile) document.getElementById('editPinnedBtn').style.display = '';
    }

    /* ── PINNED COACHING PROFILE — SAFE READ/EDIT MODE ───────── */
    let coachingProfileBeforeEdit = '';

    function renderCoachingProfileReadView(text) {
      const view = document.getElementById('coachingProfileReadView');
      if (!view) return;

      if (!text || !text.trim()) {
        view.textContent = 'No coaching profile yet. Click “Edit Coaching Profile” to add the pinned coaching profile.';
        view.classList.add('empty-hint');
      } else {
        view.textContent = text;
        view.classList.remove('empty-hint');
      }
    }

    function startEditCoachingProfile() {
      if (isMobile) return;

      const s = getStudent(currentStudentId);
      if (!s) return;

      coachingProfileBeforeEdit = s.coachingProfile || '';

      document.getElementById('coachingProfile').value = coachingProfileBeforeEdit;
      document.getElementById('coachingProfileReadView').style.display = 'none';
      document.getElementById('coachingProfileEditWrap').classList.add('visible');
      document.getElementById('editCoachingProfileBtn').style.display = 'none';
      document.getElementById('coachingProfile').focus();
    }

    function saveCoachingProfile() {
      const s = getStudent(currentStudentId);
      if (!s) return;

      const newText = document.getElementById('coachingProfile').value;

      if (coachingProfileBeforeEdit && coachingProfileBeforeEdit !== newText) {
        if (!s.coachingProfileBackups) s.coachingProfileBackups = [];
        s.coachingProfileBackups.unshift({
          savedAt: new Date().toISOString(),
          text: coachingProfileBeforeEdit
        });
        if (s.coachingProfileBackups.length > 5) s.coachingProfileBackups.length = 5;
      }

      s.coachingProfile = newText;

      saveData(false);
      renderCoachingProfileReadView(newText);
      exitCoachingProfileEditMode();

    }

    function cancelEditCoachingProfile() {
      renderCoachingProfileReadView(coachingProfileBeforeEdit);
      exitCoachingProfileEditMode();
    }

    function exitCoachingProfileEditMode() {
      document.getElementById('coachingProfileReadView').style.display = '';
      document.getElementById('coachingProfileEditWrap').classList.remove('visible');
      if (!isMobile) document.getElementById('editCoachingProfileBtn').style.display = '';
    }

    /* ── STUDENT HELPERS ────────────────────────────────────── */
    function getStudent(id) {
      return state.students.find(s => s.id === id);
    }

    function createStudent(name) {
      return {
        id: crypto.randomUUID(),
        name: name || 'New Student',
        status: '', module: '', section: '',
        pinnedNote: '',
        pinnedNoteBackups: [],
        coachingProfile: '',
        coachingProfileBackups: [],
        nextLesson: null,
        notes: [],
        createdAt: new Date().toISOString(),
      };
    }

    function getAvatarInitials(name) {
      if (!name) return '?';
      const parts = name.trim().split(/\s+/);
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function getModuleUrl(moduleName) {
      const clean = (moduleName || '').trim().toLowerCase();
      const m = MODULES.find(x => x.name.toLowerCase() === clean);
      return m ? m.url : null;
    }

    /* ── MODULE SECTIONS CONSTANT ───────────────────────────── */
    const MODULE_SECTIONS = [
      'Landing',
      'Overview',
      'Skill Path',
      'Core Framework',
      'Framework Map',
      'Skill 1',
      'Skill 2',
      'Skill 3',
      'Skill 4',
      'Skill 5',
      'Skill 6',
      'Put It Together',
      'Language Bank',
      'Practice Prompts',
      'Challenge Bank',
      'What Good Looks Like',
      'Module Complete',
      'Bonus Round',
      'Quick Reference',
    ];

    /* ── INIT MODULE DROPDOWN ───────────────────────────────── */
    function initModuleDropdown() {
      const input = document.getElementById('fieldModule');
      if (input) input.placeholder = 'Search module…';
    }

    function getModuleMatches(query) {
      const q = (query || '').trim().toLowerCase();
      if (!q) return MODULES;
      return MODULES.filter(m => m.name.toLowerCase().includes(q));
    }

    function filterModulePicker(query) {
      const dropdown = document.getElementById('modulePickerDropdown');
      if (!dropdown) return;

      const matches = getModuleMatches(query);

      if (!matches.length) {
        dropdown.innerHTML = '<div class="module-picker-empty">No matching module</div>';
        dropdown.classList.add('open');
        return;
      }

      dropdown.innerHTML = matches.map(m =>
        `<div class="module-picker-item" data-crm-mousedown="selectModuleFromPicker" data-crm-arg="${escHtml(m.name)}">${escHtml(m.name)}</div>`
      ).join('');

      dropdown.classList.add('open');
    }

    function selectModuleFromPicker(moduleName) {
      const input = document.getElementById('fieldModule');
      const dropdown = document.getElementById('modulePickerDropdown');
      if (!input) return;

      input.value = moduleName;
      if (dropdown) dropdown.classList.remove('open');

      save();
      moduleChanged();
    }

    function closeModulePickerDelayed() {
      const studentId=currentStudentId;
      setTimeout(() => {
        if(currentStudentId!==studentId)return;
        commitModulePickerValue();
        closeModulePicker();
      }, 150);
    }

    function closeModulePicker() {
      const dropdown = document.getElementById('modulePickerDropdown');
      if (dropdown) dropdown.classList.remove('open');
    }

    function commitModulePickerValue() {
      const input = document.getElementById('fieldModule');
      const s = getStudent(currentStudentId);
      if (!input || !s) return;

      const raw = input.value.trim();

      if (!raw) {
        input.value = '';
        save();
        return;
      }

      const exact = MODULES.find(m => m.name.toLowerCase() === raw.toLowerCase());
      if (exact) {
        input.value = exact.name;
        save();
        return;
      }

      const matches = getModuleMatches(raw);
      if (matches.length === 1) {
        input.value = matches[0].name;
        save();
        return;
      }

      input.value = s.module || '';
      showToast('Select an official module', 'warning');
    }

    function onModulePickerKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModulePicker();
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        const input = document.getElementById('fieldModule');
        if (!input) return;

        const matches = getModuleMatches(input.value);
        if (matches.length) {
          selectModuleFromPicker(matches[0].name);
        }
      }
    }

    /* ── INIT SECTION DROPDOWN ──────────────────────────────── */
    function initSectionDropdown() {
      const sel = document.getElementById('fieldSection');
      sel.innerHTML = '<option value="">— Not started —</option>';
      MODULE_SECTIONS.forEach(sec => {
        const opt = document.createElement('option');
        opt.value = sec;
        opt.textContent = sec;
        sel.appendChild(opt);
      });
    }

    function getOfficialSection(value) {
      const clean = (value || '').trim();
      return MODULE_SECTIONS.includes(clean) ? clean : '';
    }

    function setSectionDropdown(value) {
      const sel = document.getElementById('fieldSection');
      sel.value = getOfficialSection(value);
    }

    /* ── VIEWS ──────────────────────────────────────────────── */
    function showLanding() {
      if(editorDirty()&&!confirm('Discard unsaved editor changes?'))return;
      if(getStudent(currentStudentId)&&!isMobile)save();
      document.getElementById('landingView').classList.add('active');
      document.getElementById('profileView').classList.remove('active');
      document.getElementById('topbarProfileNav').classList.remove('visible');
      currentStudentId = null;
      renderStudentGrid();
      const ls = document.getElementById('landingSearch');
      if (ls) ls.value = '';
      filterStudents('');
      updatePreviewCard(null, '');
    }

    function showProfile(id) {
      if(currentStudentId!==id&&editorDirty()&&!confirm('Discard unsaved editor changes?'))return;
      if(currentStudentId!==id&&getStudent(currentStudentId)&&!isMobile)save();
      currentStudentId = id;
      const s = getStudent(id);
      if (!s) { showLanding(); return; }

      document.getElementById('landingView').classList.remove('active');
      document.getElementById('profileView').classList.add('active');
      document.getElementById('topbarProfileNav').classList.add('visible');

      // Populate fields
      document.getElementById('fieldName').value = s.name || '';
      document.getElementById('fieldStatus').value = s.status || '';
      document.getElementById('fieldModule').value = s.module || '';
      s.section = getOfficialSection(s.section);
      setSectionDropdown(s.section);

      // Pinned note — always start in read view
      renderPinnedReadView(s.pinnedNote || '');
      document.getElementById('pinnedEditWrap').classList.remove('visible');
      document.getElementById('pinnedReadView').style.display = '';
      if (!isMobile) document.getElementById('editPinnedBtn').style.display = '';

      // Pinned coaching profile — always start in read view
      renderCoachingProfileReadView(s.coachingProfile || '');
      document.getElementById('coachingProfileEditWrap').classList.remove('visible');
      document.getElementById('coachingProfileReadView').style.display = '';
      if (!isMobile) document.getElementById('editCoachingProfileBtn').style.display = '';

      renderNextLesson(s);
      renderLessonNotes(s);

      // Restore draft
      const draft = activeDraft(id);
      if (draft&&!isMobile) {
        expandNoteEditor();
        document.getElementById('noteInput').value = draft.body;
      } else {
        collapseNoteEditor();
      }

      // Scroll to top of profile
      window.scrollTo({ top: 0, behavior: 'smooth' });

      if (isMobile) disableEditFields();
    }

    /* ── STUDENT GRID ───────────────────────────────────────── */
    function getNextUpStudent() {
      const now = new Date();

      const upcoming = state.students
        .filter(s => s.nextLesson && s.nextLesson.date)
        .map(s => {
          const start = s.nextLesson.start || '23:59';
          const dateObj = new Date(`${s.nextLesson.date}T${start}:00`);
          return { student: s, dateObj };
        })
        .filter(item => item.dateObj >= now)
        .sort((a, b) => a.dateObj - b.dateObj);

      return upcoming.length ? upcoming[0].student : null;
    }

    function renderNextUpCard() {
      const card = document.getElementById('nextUpCard');
      if (!card) return;

      const s = getNextUpStudent();

      if (!s) {
        card.onclick = null;
        card.innerHTML = `
      <div class="next-up-empty">
        <div class="queue-kicker">Next Up</div>
        <div class="next-up-empty-title">No upcoming lessons set</div>
        <div class="next-up-empty-text">
          Add next lesson times from each student profile and this area becomes your live prep queue.
        </div>
      </div>
    `;
        return;
      }

      const initials = getAvatarInitials(s.name);
      const nextStr = formatNextLessonShort(s.nextLesson);
      const moduleUrl = getModuleUrl(s.module);

      card.onclick = () => showProfile(s.id);

      card.innerHTML = `
    <div class="next-up-inner">
      <div>
        <div class="queue-kicker">Next Up</div>
        <div class="next-up-primary">
          <div class="next-up-avatar">${escHtml(initials)}</div>
          <div>
            <div class="next-up-name">${escHtml(s.name || 'Unnamed')}</div>
            ${s.status ? `<div class="next-up-status">${escHtml(s.status)}</div>` : ''}
            <div class="next-up-actions">
              <button class="btn btn-primary btn-sm" data-crm-click="showProfileStop" data-crm-arg="${escHtml(s.id)}">Open Profile</button>
              ${moduleUrl ? `<button class="btn btn-outline btn-sm" data-crm-click="openModuleStop" data-crm-arg="${escHtml(moduleUrl)}">Open Module</button>` : ''}
              <button class="btn btn-outline btn-sm" data-crm-click="openPreplyStop">Open Preply</button>
            </div>
          </div>
        </div>
      </div>

      <div class="next-up-meta">
        <div class="next-up-panel">
          <span class="next-up-label">Lesson Time</span>
          <span class="sc-next">${escHtml(nextStr || 'No time set')}</span>
        </div>

        ${s.module ? `
          <div class="next-up-panel">
            <span class="next-up-label">Module</span>
            <span class="sc-badge">${escHtml(s.module)}</span>
          </div>
        ` : ''}

        ${s.section ? `
          <div class="next-up-panel">
            <span class="next-up-label">Start From</span>
            <div class="next-up-value">${escHtml(s.section)}</div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
    }

    function renderStudentGrid(filter) {
      const grid = document.getElementById('studentsGrid');
      const count = document.getElementById('studentsCount');
      let students = [...state.students].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      if (filter) {
        const f = filter.toLowerCase();
        students = students.filter(s =>
          (s.name || '').toLowerCase().includes(f) ||
          (s.module || '').toLowerCase().includes(f) ||
          (s.status || '').toLowerCase().includes(f)
        );
      }
      count.textContent = state.students.length
        ? `${students.length} of ${state.students.length} student${state.students.length !== 1 ? 's' : ''}`
        : '';

      if (students.length === 0) {
        grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">
          <svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </div>
        <h3>${state.students.length === 0 ? 'No students yet' : 'No results'}</h3>
        <p>${state.students.length === 0
            ? 'Add your first student to start building your coaching context.'
            : 'Try a different search term.'}</p>
        ${state.students.length === 0 && !isMobile ? '<button class="btn btn-primary" data-crm-click="openAddStudent"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>Add First Student</button>' : ''}
      </div>`;
        return;
      }

      grid.innerHTML = students.map(s => {
        const initials = getAvatarInitials(s.name);
        const noteCount = (s.notes || []).filter(n => !n.archived).length;
        const nextStr = formatNextLessonShort(s.nextLesson);
        return `
      <div class="student-card" data-crm-click="showProfile" data-crm-arg="${escHtml(s.id)}">
        <div class="student-card-header">
          <div class="student-avatar">${escHtml(initials)}</div>
          <div class="student-card-name">${escHtml(s.name || 'Unnamed')}</div>
          <div class="student-card-chevron">
            <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
          </div>
        </div>
        ${s.status ? `<div class="student-card-row"><span class="sc-label">Status</span><span class="sc-value">${escHtml(s.status)}</span></div>` : ''}
        ${nextStr ? `<div class="student-card-row"><span class="sc-next"><svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${escHtml(nextStr)}</span></div>` : ''}
        ${s.section ? `<div class="student-card-row"><span class="sc-label">Section</span><span class="sc-value">${escHtml(s.section)}</span></div>` : ''}
        ${s.module ? `<div class="student-card-row"><span class="sc-label">Module</span><span class="sc-badge">${escHtml(s.module)}</span></div>` : ''}
        ${noteCount > 0 ? `<div style="font-size:11.5px;color:var(--muted-light);margin-top:2px;">${noteCount} lesson note${noteCount !== 1 ? 's' : ''}</div>` : ''}
      </div>`;
      }).join('');
    }

    function filterStudents(val) { renderStudentGrid(val); }

    /* ── LANDING SEARCH + PREVIEW CARD ─────────────────────── */
    function onLandingSearch(val) {
      filterStudents(val);
      updatePreviewCard(null, val);
    }

    function onLandingSearchKey(e) {
      if (e.key === 'Enter') {
        const val = document.getElementById('landingSearch').value.trim();
        const match = getBestMatch(val);
        if (match) showProfile(match.id);
      }
      if (e.key === 'Escape') {
        document.getElementById('landingSearch').value = '';
        filterStudents('');
        updatePreviewCard(null, '');
      }
    }

    function getBestMatch(query) {
      if (!query) return null;
      const f = query.toLowerCase();
      return [...state.students]
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        .find(s =>
          (s.name || '').toLowerCase().includes(f) ||
          (s.module || '').toLowerCase().includes(f) ||
          (s.status || '').toLowerCase().includes(f)
        ) || null;
    }

    function getMostRecent() {
      if (!state.students.length) return null;
      return [...state.students].sort((a, b) => {
        const at = a.updatedAt || a.createdAt || '';
        const bt = b.updatedAt || b.createdAt || '';
        return bt.localeCompare(at);
      })[0];
    }

    let previewStudentId = null;

    function updatePreviewCard(forcedStudent, searchVal) {
      const card = document.getElementById('previewCard');
      const zone = document.querySelector('.landing-preview-zone');
      if (!card || !zone) return;

      const query = (searchVal || '').trim();

      previewStudentId = null;
      card.onclick = null;

      if (!query) {
        zone.classList.remove('active');
        card.className = 'preview-card';
        card.innerHTML = '';
        return;
      }

      const student = forcedStudent || getBestMatch(query);
      zone.classList.add('active');

      if (!student) {
        card.className = 'preview-card';
        card.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <div class="student-avatar" style="width:34px;height:34px;font-size:13px;border-radius:8px;">?</div>
        <div>
          <div class="preview-card-name">No matching student</div>
          <div style="font-size:12.5px;color:var(--muted);">Try another name, module, or status.</div>
        </div>
      </div>
    `;
        return;
      }

      previewStudentId = student.id;
      card.className = 'preview-card clickable';
      card.onclick = () => showProfile(student.id);

      const initials = getAvatarInitials(student.name);
      const nextStr = formatNextLessonShort(student.nextLesson);
      const noteCount = (student.notes || []).filter(n => !n.archived).length;

      card.innerHTML =
        '<div class="preview-card-head">' +
        '<div class="student-avatar" style="width:36px;height:36px;font-size:13px;border-radius:9px;">' + escHtml(initials) + '</div>' +
        '<div class="preview-card-title-block">' +
        '<div class="preview-card-name">' + escHtml(student.name || 'Unnamed') + '</div>' +
        (student.status ? '<div style="font-size:12.5px;color:var(--muted);margin-top:3px;">' + escHtml(student.status) + '</div>' : '') +
        '</div>' +
        '<div class="preview-card-arrow">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' +
        '</div>' +
        '</div>' +
        '<div class="preview-card-detail-grid">' +
        (nextStr
          ? '<div class="preview-card-detail"><span class="preview-card-detail-label">Next Lesson</span><span class="sc-next" style="font-size:11.5px;">' + escHtml(nextStr) + '</span></div>'
          : '<div class="preview-card-detail"><span class="preview-card-detail-label">Next Lesson</span><span class="preview-card-detail-value">Not set</span></div>'
        ) +
        (student.module
          ? '<div class="preview-card-detail"><span class="preview-card-detail-label">Module</span><span class="sc-badge" style="font-size:11px;">' + escHtml(student.module) + '</span></div>'
          : '<div class="preview-card-detail"><span class="preview-card-detail-label">Module</span><span class="preview-card-detail-value">Not selected</span></div>'
        ) +
        '</div>';
    }

    /* ── PROFILE SEARCH (switch student) ───────────────────── */
    function filterProfileSearch(val) {
      const dropdown = document.getElementById('profileSearchDropdown');
      if (!val.trim()) { dropdown.classList.remove('open'); return; }
      const f = val.toLowerCase();
      const matches = state.students.filter(s =>
        (s.name || '').toLowerCase().includes(f) && s.id !== currentStudentId
      ).slice(0, 6);
      if (matches.length === 0) { dropdown.classList.remove('open'); return; }
      dropdown.innerHTML = matches.map(s =>
        `<div class="psd-item" data-crm-mousedown="switchToStudent" data-crm-arg="${escHtml(s.id)}">${escHtml(s.name)}</div>`
      ).join('');
      dropdown.classList.add('open');
    }

    function closeProfileSearch() {
      setTimeout(() => {
        document.getElementById('profileSearchDropdown').classList.remove('open');
        document.getElementById('profileSearch').value = '';
      }, 150);
    }

    function switchToStudent(id) {
      showProfile(id);
    }

    /* ── ADD STUDENT MODAL ──────────────────────────────────── */
    function openAddStudent() {
      if (isMobile) return;
      document.getElementById('addStudentModalTitle').textContent = 'Add Student';
      document.getElementById('newStudentName').value = '';
      openModal('addStudentModal');
      setTimeout(() => document.getElementById('newStudentName').focus(), 50);
    }

    function closeAddStudent() { closeModal('addStudentModal'); }

    function saveNewStudent() {
      if(!ready||isMobile)return;
      const name = document.getElementById('newStudentName').value.trim();
      if (!name || name.length>300) { showToast('Enter a student name (1–300 characters)', 'warning'); return; }
      const student = createStudent(name);
      state.students.push(student);
      saveData(true);
      closeAddStudent();
      renderStudentGrid();
      renderNextUpCard();
      showProfile(student.id);

    }

    /* ── DELETE STUDENT ─────────────────────────────────────── */
    function confirmDeleteStudent() {
      if (isMobile) return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      if(pendingWrites()){showToast('Confirm pending cloud saves before deleting a student.','warning');return;}
      openConfirm(
        'Delete Student',
        `Move "${s.name}" to deleted records?`,
        'The student and all notes remain recoverable in the database.',
        () => {
          if(pendingWrites()){showToast("Confirm pending cloud saves before deleting a student.","warning");return;}
          drafts.delete(s.id);
          state.students = state.students.filter(x => x.id !== s.id);
          saveData(true);
          showLanding();
    
        },
        'Delete Student'
      );
    }

    /* ── NEXT LESSON ────────────────────────────────────────── */
    function openNextLesson() {
      if (isMobile) return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      if (s.nextLesson) {
        document.getElementById('nlDate').value = s.nextLesson.date || '';
        document.getElementById('nlStart').value = s.nextLesson.start || '';

        const duration = s.nextLesson.duration || inferDurationFromStartEnd(s.nextLesson.start, s.nextLesson.end);
        document.getElementById('nlDuration').value = String(duration || 50);

        document.getElementById('nlNote').value = s.nextLesson.note || '';
      } else {
        document.getElementById('nlDate').value = '';
        document.getElementById('nlStart').value = '';
        document.getElementById('nlDuration').value = '50';
        document.getElementById('nlNote').value = '';
      }
      openModal('nextLessonModal');
      setTimeout(() => document.getElementById('nlDate').focus(), 50);
    }

    function closeNextLesson() { closeModal('nextLessonModal'); }

    function saveNextLesson() {
      if(!ready||isMobile)return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      const date = document.getElementById('nlDate').value;
      const start = document.getElementById('nlStart').value;
      const duration = Number(document.getElementById('nlDuration').value || 50);
      const end = start ? addMinutesToTime(start, duration) : '';
      const note = document.getElementById('nlNote').value.trim();
      if (!date) { showToast('Please set a date', 'warning'); return; }
      s.nextLesson = { date, start, end, duration, note };
      saveData(true);
      renderNextLesson(s);
      closeNextLesson();

    }

    function clearNextLesson() {
      if(!ready||isMobile)return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      s.nextLesson = null;
      saveData();
      renderNextLesson(s);
      closeNextLesson();
      
    }

    function renderNextLesson(s) {
      const el = document.getElementById('nextLessonDisplay');
      if (!s.nextLesson || !s.nextLesson.date) {
        el.textContent = '—';
        el.className = 'next-lesson-value empty';
      } else {
        const nl = s.nextLesson;
        const d = new Date(nl.date + 'T00:00:00');
        const dateStr = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
        const duration = nl.duration || inferDurationFromStartEnd(nl.start, nl.end);
        const timeStr = nl.start ? formatTime12(nl.start) : '';

        el.innerHTML = `<strong>${escHtml(dateStr)}</strong>` +
          (timeStr ? ` · ${escHtml(timeStr)}` : '') +
          (duration ? `<br><span style="font-size:12.5px;color:var(--muted);font-weight:500;">${escHtml(String(duration))} min</span>` : '') +
          (nl.note ? `<br><span style="font-size:12.5px;color:var(--muted);font-weight:400;">${escHtml(nl.note)}</span>` : '');
        el.className = 'next-lesson-value';
      }
    }

    function populateNextLessonStartTimes() {
      const sel = document.getElementById('nlStart');
      if (!sel) return;

      sel.innerHTML = '<option value="">— Select start time —</option>';

      for (let hour = 0; hour < 24; hour++) {
        [0, 30].forEach(minute => {
          const value = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
          const opt = document.createElement('option');
          opt.value = value;
          opt.textContent = formatTime12(value);
          sel.appendChild(opt);
        });
      }
    }

    function formatTime12(timeStr) {
      if (!timeStr) return '';
      const [hRaw, mRaw] = timeStr.split(':');
      let hour = Number(hRaw);
      const minute = String(mRaw || '00').padStart(2, '0');
      const suffix = hour >= 12 ? 'PM' : 'AM';
      hour = hour % 12;
      if (hour === 0) hour = 12;
      return `${hour}:${minute} ${suffix}`;
    }

    function timeStringToMinutes(timeStr) {
      if (!timeStr) return null;
      const [h, m] = timeStr.split(':').map(Number);
      if (Number.isNaN(h) || Number.isNaN(m)) return null;
      return h * 60 + m;
    }

    function minutesToTimeString(totalMinutes) {
      const minutesInDay = 24 * 60;
      const normalized = ((totalMinutes % minutesInDay) + minutesInDay) % minutesInDay;
      const hour = Math.floor(normalized / 60);
      const minute = normalized % 60;
      return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
    }

    function addMinutesToTime(timeStr, minutesToAdd) {
      const startMinutes = timeStringToMinutes(timeStr);
      if (startMinutes === null) return '';
      return minutesToTimeString(startMinutes + Number(minutesToAdd || 0));
    }

    function inferDurationFromStartEnd(start, end) {
      const startMinutes = timeStringToMinutes(start);
      const endMinutes = timeStringToMinutes(end);
      if (startMinutes === null || endMinutes === null) return 50;

      let diff = endMinutes - startMinutes;
      if (diff < 0) diff += 24 * 60;

      if (diff === 25 || diff === 50) return diff;
      return 50;
    }

    function formatNextLessonShort(nl) {
      if (!nl || !nl.date) return null;
      const d = new Date(nl.date + 'T00:00:00');
      const dateStr = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      const duration = nl.duration || inferDurationFromStartEnd(nl.start, nl.end);

      if (!nl.start) return dateStr;
      return duration
        ? `${dateStr} · ${formatTime12(nl.start)} · ${duration} min`
        : `${dateStr} · ${formatTime12(nl.start)}`;
    }

    /* ── MODULE CHANGED ─────────────────────────────────────── */
    function moduleChanged() {
      // nothing special — button opens URL on demand
    }

    /* ── OPEN EXTERNAL ──────────────────────────────────────── */
    function openPreply() {
      // Always open My Students — no student-specific link needed
      window.open('https://preply.com/en/my-students', '_blank', 'noopener,noreferrer');
    }

    function openCurrentModule() {
      const s = getStudent(currentStudentId);
      if (!s || !s.module) { showToast('No module selected', 'warning'); return; }
      const url = getModuleUrl(s.module);
      if (!url) { showToast('Module URL not found', 'warning'); return; }
      window.open(url, '_blank', 'noopener,noreferrer');
    }

    /* ── LESSON NOTES ───────────────────────────────────────── */
    function expandNoteEditor() {
      if(!ready||isMobile)return;
      if(drafts.get(currentStudentId)?.submitted&&pendingWrites()){showToast('Confirm the previous note save before starting another.','warning');return;}
      document.getElementById('addNoteCollapsed').style.display = 'none';
      document.getElementById('addNoteExpanded').style.display = 'block';
      document.getElementById('addNoteCard').classList.add('active');
      document.getElementById('templateBtn').style.display = '';
      document.getElementById('noteInput').focus();
    }

    function collapseNoteEditor() {
      document.getElementById('addNoteCollapsed').style.display = 'block';
      document.getElementById('addNoteExpanded').style.display = 'none';
      document.getElementById('addNoteCard').classList.remove('active');
      document.getElementById('templateBtn').style.display = 'none';
      document.getElementById('noteInput').value = '';
    }

    function cancelNoteEditor() {
      const s = getStudent(currentStudentId);
      if(!ready||isMobile)return;
      const d=s&&activeDraft(s.id);
      if(d){if(!confirm("Discard this saved lesson draft?"))return;drafts.set(s.id,{...d,body:""});scheduleSave();}
      collapseNoteEditor();
    }

    function noteEditorFocused() {
      document.getElementById('addNoteCard').classList.add('active');
    }

    function noteDraftChanged() {
      const s = getStudent(currentStudentId);
      if (!s) return;
      if(!ready||isMobile)return;
      const val=document.getElementById('noteInput').value, prior=drafts.get(s.id);
      if(!val.trim()&&(!prior||prior.submitted))return;
      const d=prior&&!prior.submitted&&prior.body.trim()?prior:{noteId:crypto.randomUUID(),lessonAt:new Date().toISOString()};
      drafts.set(s.id,{...d,body:val});
      scheduleSave(500);
    }

    function insertTemplate() {
      if(!ready||isMobile||drafts.get(currentStudentId)?.submitted&&pendingWrites())return;
      const ta = document.getElementById('noteInput');
      ta.value = NOTE_TEMPLATE;
      expandNoteEditor();
      ta.focus();
      noteDraftChanged();
    }

    function saveNote() {
      if (isMobile) return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      const body = document.getElementById('noteInput').value.trim();
      if (!body) { showToast('Note is empty', 'warning'); return; }

      if(!ready)return;
      const d=activeDraft(s.id)||{noteId:crypto.randomUUID(),lessonAt:new Date().toISOString(),body};
      const note = {
        id:d.noteId,
        createdAt:d.lessonAt,
        body:body,
        archived:false,
      };
      if((s.notes||[]).some(n=>n.id===note.id)){showToast('This draft is already submitted. Preserve your changes before reloading.','warning');return;}
      if (!s.notes) s.notes = [];
      s.notes.unshift(note);

      // Auto-detect "Current section:" line
      const sectionMatch = body.match(/Current section:\s*\n?([^\n]+)/i) ||
        body.match(/Current section:\s*([^\n]+)/i);
      if (sectionMatch && sectionMatch[1]) {
        const detectedSection = getOfficialSection(sectionMatch[1]);

        if (detectedSection) {
          s.section = detectedSection;
          setSectionDropdown(detectedSection);
          showToast('Current section updated to: ' + detectedSection);
        }
      }

      // Preserve the draft until the note has been confirmed by Supabase.
      drafts.set(s.id,{...d,body,submitted:true});
      saveData(true);
      collapseNoteEditor();
      renderLessonNotes(s);

    }

    function renderLessonNotes(s) {
      const container = document.getElementById('lessonNotesList');
      const notes = (s.notes || []).filter(n => !n.archived);
      if (notes.length === 0) {
        container.innerHTML = `
      <div class="lesson-notes-header">
        <span class="lesson-notes-title">Lesson Notes</span>
      </div>
      <div class="empty-state" style="padding:36px 24px;">
        <div class="text-muted">No lesson notes yet. Add your first note after a session.</div>
      </div>`;
        return;
      }
      const header = `
    <div class="lesson-notes-header">
      <span class="lesson-notes-title">Lesson Notes · ${notes.length}</span>
    </div>`;
      const noteCards = notes.map(n => renderNoteCard(n)).join('');
      container.innerHTML = header + noteCards;
      if (isMobile) {
        container.querySelectorAll('.note-card-actions button').forEach(b => b.style.display = 'none');
      }
    }

    function renderNoteCard(n) {
      const date = formatNoteDate(n.createdAt);
      const bodyHtml = escHtml(n.body || '');
      return `
    <div class="note-card" id="noteCard_${n.id}">
      <div class="note-card-header">
        <span class="note-card-date">${date}</span>
        <div class="note-card-actions">
          <button class="btn btn-ghost btn-sm btn-icon" data-crm-click="openNoteEdit" data-crm-arg="${escHtml(n.id)}" title="Edit">
            <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="btn btn-ghost btn-sm btn-icon" data-crm-click="archiveNote" data-crm-arg="${escHtml(n.id)}" title="Archive note">
            <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>
          </button>
          <button type="button" class="btn btn-ghost btn-sm btn-icon note-delete-action" data-crm-click="deleteNote" data-crm-arg="${escHtml(n.id)}" title="Delete note" aria-label="Delete note">
            <svg aria-hidden="true" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>
          </button>
        </div>
      </div>
      <div class="note-card-body">${bodyHtml}</div>
    </div>`;
    }

    function formatNoteDate(isoStr) {
      if (!isoStr) return '';
      const d = new Date(isoStr);
      const opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true };
      let str = d.toLocaleString('en-GB', opts);
      // Try to append timezone abbreviation
      try {
        const tzAbbr = new Intl.DateTimeFormat('en', { timeZoneName: 'short' })
          .formatToParts(d).find(p => p.type === 'timeZoneName');
        if (tzAbbr) str += ' · ' + tzAbbr.value;
      } catch (e) { }
      return str;
    }

    /* ── ARCHIVE NOTE ───────────────────────────────────────── */
    function archiveNote(noteId) {
      if (isMobile) return;
      openConfirm(
        'Archive lesson note?',
        'This note will be hidden from the main feed. You can restore it from Settings.',
        'No note is permanently deleted here.',
        () => {
          const s = getStudent(currentStudentId);
          if (!s) return;
          const note = (s.notes || []).find(n => n.id === noteId);
          if (note) { note.archived = true; }
          saveData(true);
          renderLessonNotes(s);
          
        },
        'Archive'
      );
    }

    /* ── EDIT NOTE ──────────────────────────────────────────── */
    function openNoteEdit(noteId) {
      if (isMobile) return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      const note = (s.notes || []).find(n => n.id === noteId);
      if (!note) return;
      document.getElementById('editNoteId').value = noteId;
      document.getElementById('editNoteBody').value = note.body || '';
      openModal('noteEditModal');
      setTimeout(() => document.getElementById('editNoteBody').focus(), 50);
    }

    function closeNoteEdit() { closeModal('noteEditModal'); }

    function saveNoteEdit() {
      if(!ready||isMobile)return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      const noteId = document.getElementById('editNoteId').value;
      const body = document.getElementById('editNoteBody').value;
      if(!body.trim()){showToast('Note is empty','warning');return;}
      const note = (s.notes || []).find(n => n.id === noteId);
      if (note) {
        note.body = body;
        note.editedAt = new Date().toISOString();
      }
      saveData(true);
      renderLessonNotes(s);
      closeNoteEdit();

    }

    /* ── ARCHIVED NOTES VIEW ────────────────────────────────── */
    function renderArchivedNotes() {
      const container = document.getElementById('archivedNotesContainer');
      const s = getStudent(currentStudentId);
      let archived = [];
      if (s) {
        archived = (s.notes || []).filter(n => n.archived);
      }
      if (archived.length === 0) {
        container.innerHTML = '<div class="text-muted">No archived notes for the current student.</div>';
        return;
      }
      container.innerHTML = `<div class="archive-list">` + archived.map(n => `
    <div style="background:var(--bg-warm);border:1px solid var(--border);border-radius:var(--radius-sm);padding:12px 14px;margin-bottom:4px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <span style="font-size:12px;color:var(--muted);">${formatNoteDate(n.createdAt)}</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-outline btn-sm" data-crm-click="restoreNote" data-crm-arg="${escHtml(n.id)}">Restore</button>
          <button class="btn btn-danger btn-sm" data-crm-click="deleteNote" data-crm-arg="${escHtml(n.id)}">Delete</button>
        </div>
      </div>
      <div style="font-size:13px;color:var(--navy);line-height:1.6;white-space:pre-wrap;max-height:100px;overflow:hidden;">${escHtml((n.body || '').slice(0, 300))}${n.body && n.body.length > 300 ? '…' : ''}</div>
    </div>`).join('') + '</div>';
    }

    function restoreNote(noteId) {
      if(!ready||isMobile)return;
      const s = getStudent(currentStudentId);
      if (!s) return;
      const note = (s.notes || []).find(n => n.id === noteId);
      if (note) { note.archived = false; }
      saveData(true);
      renderLessonNotes(s);
      renderArchivedNotes();

    }

    function deleteNote(noteId) {
      if (!ready || isMobile) return;
      const studentId = currentStudentId;
      const student = getStudent(studentId);
      const note = student?.notes?.find(n => n.id === noteId);
      if (!note) return;
      if(drafts.get(studentId)?.submitted && drafts.get(studentId)?.noteId===noteId && pendingWrites()){showToast('Confirm the note save before deleting it.','warning');return;}
      openConfirm(
        'Delete lesson note?',
        note.archived ? 'Remove this note from the archive?' : 'Remove this note from the lesson history?',
        'You can recover this note in Settings → Record Recovery.',
        () => {
          if (!ready || isMobile || currentStudentId !== studentId) return;
          const s = getStudent(studentId);
          if (!s?.notes?.some(n => n.id === noteId)) return;
          s.notes = s.notes.filter(n => n.id !== noteId);
          saveData(true);
          renderLessonNotes(s);
          renderArchivedNotes();
        },
        'Delete Note'
      );
    }

    /* ── SYNC STATE ─────────────────────────────────────────── */
    function setSyncState(st, customLabel) {
      syncState = st;
      const badge = document.getElementById('syncBadge');
      const t = new Date();
      const timeStr = t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
      const labels={'saving':'Saving to cloud…','saved':'Cloud saved · '+timeStr,'failed':'Not saved','draft':'Unsaved draft','connecting':'Connecting…'};
      const status=document.getElementById('syncStatusText');
      if(status)status.textContent=customLabel||labels[st]||st;
      badge.textContent = customLabel || labels[st] || st;
      badge.className = 'sync-badge';
      if (['saved', 'synced'].includes(st)) badge.classList.add('saved');
      if (['saving', 'syncing'].includes(st)) badge.classList.add('syncing');
      if (st === 'failed') badge.classList.add('failed');
      if (st === 'draft') badge.classList.add('unsynced');
    }

    function openSettings(){
      document.getElementById('settHeroImageUrl').value=state.settings.heroImageUrl||'';
      document.getElementById('heroImageToggle').checked=!!state.settings.heroImageEnabled;
      renderArchivedNotes();
      openModal('settingsModal');
    }
    function closeSettings(){closeModal('settingsModal');}
    function openRecovery(){
      if(!ready)return;
      if(unsaved()){showToast('Finish or preserve unsaved changes before opening recovery.','warning');return;}
      window.location.assign('./recovery.html');
    }
    window.addEventListener('pageshow',event=>{if(event.persisted&&!unsaved())location.reload();});


    /* ── LANDING SCREENSAVER ─────────────────────────────────── */
    function renderHeroScreensaver() {
      const el = document.getElementById('heroScreensaver');
      if (!el) return;

      const url = (state.settings.heroImageUrl || '').trim();
      const enabled = !!state.settings.heroImageEnabled;

      if (!enabled || !url || !isSafeImageUrl(url)) {
        el.style.backgroundImage = '';
        el.classList.remove('active');
        return;
      }

      el.style.backgroundImage = `url("${escapeCssUrl(url)}")`;
      el.classList.add('active');
    }

    function saveHeroImageSettings() {
      if(!ready||isMobile)return;
      const url = document.getElementById('settHeroImageUrl').value.trim();
      const enabled = document.getElementById('heroImageToggle').checked;

      if (url && !isSafeImageUrl(url)) {
        showToast('Use a valid HTTPS image URL', 'warning');
        return;
      }

      state.settings.heroImageUrl = url;
      state.settings.heroImageEnabled = enabled && !!url;

      if (!url) {
        document.getElementById('heroImageToggle').checked = false;
        state.settings.heroImageEnabled = false;
      }

      saveData();
      renderHeroScreensaver();

    }

    function clearHeroImageSettings() {
      if(!ready||isMobile)return;
      state.settings.heroImageUrl = '';
      state.settings.heroImageEnabled = false;

      const input = document.getElementById('settHeroImageUrl');
      const toggle = document.getElementById('heroImageToggle');

      if (input) input.value = '';
      if (toggle) toggle.checked = false;

      saveData();
      renderHeroScreensaver();
      
    }

    function isSafeImageUrl(url) {
      try{const parsed=new URL(url);return parsed.protocol==='https:'&&!parsed.username&&!parsed.password;}catch{return false;}
    }

    function escapeCssUrl(url) {
      return String(url).replace(/["\\\n\r]/g, '');
    }

    /* Emergency copy is explicitly a local snapshot, not a verified database backup. */
    function exportJSON(){
      if(!ready)return;
      const snapshot=JSON.parse(JSON.stringify(state));
      const s=snapshot.students.find(s=>s.id===currentStudentId);
      if(s&&document.getElementById('pinnedEditWrap').classList.contains('visible'))s.unsavedPinnedNote=document.getElementById('pinnedNote').value;
      if(s&&document.getElementById('coachingProfileEditWrap').classList.contains('visible'))s.unsavedCoachingProfile=document.getElementById('coachingProfile').value;
      if(s&&document.getElementById('noteEditModal').classList.contains('open'))s.unsavedNoteEdit={id:document.getElementById('editNoteId').value,body:document.getElementById('editNoteBody').value};
      const blob=new Blob([JSON.stringify({format:'aptum-crm-emergency-v2',exportedAt:new Date().toISOString(),pending:unsaved(),snapshot,drafts:Object.fromEntries(drafts)},null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='aptum-crm-emergency-'+new Date().toISOString().slice(0,10)+'.json';
      document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},500);
    }

    /* ── CONFIRM MODAL ──────────────────────────────────────── */
    let confirmCallback = null;
    function openConfirm(title, message, sub, callback, actionLabel) {
      document.getElementById('confirmTitle').textContent = title;
      document.getElementById('confirmMessage').textContent = message;
      document.getElementById('confirmSub').textContent = sub || '';
      document.getElementById('confirmActionBtn').textContent = actionLabel || 'Delete';
      confirmCallback = callback;
      openModal('confirmModal');
    }
    function closeConfirm() { closeModal('confirmModal'); confirmCallback = null; }
    document.getElementById('confirmActionBtn').addEventListener('click', () => {
      if (confirmCallback) { confirmCallback(); confirmCallback = null; }
      closeConfirm();
    });

    /* ── MODAL HELPERS ──────────────────────────────────────── */
    function openModal(id) {
      document.getElementById(id).classList.add('open');
      document.body.style.overflow = 'hidden';
    }
    function closeModal(id) {
      document.getElementById(id).classList.remove('open');
      document.body.style.overflow = '';
    }

    /* ── TOAST ──────────────────────────────────────────────── */
    function showToast(msg, type) {
      const wrap = document.getElementById('toastWrap');
      const toast = document.createElement('div');
      toast.className = 'toast' + (type ? ' ' + type : '');
      toast.textContent = msg;
      wrap.appendChild(toast);
      setTimeout(() => {
        toast.style.animation = 'toastOut 0.25s ease forwards';
        setTimeout(() => toast.remove(), 260);
      }, 3000);
    }

    /* ── ESC KEY ────────────────────────────────────────────── */
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        ['addStudentModal', 'nextLessonModal', 'settingsModal', 'confirmModal', 'noteEditModal'].forEach(id => {
          if (document.getElementById(id).classList.contains('open')) closeModal(id);
        });
      }
      // Cmd/Ctrl+Enter to save note
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const expanded = document.getElementById('addNoteExpanded');
        if (expanded && expanded.style.display !== 'none') {
          e.preventDefault(); saveNote();
        }
      }
    });

    /* ── ESCAPE HTML ────────────────────────────────────────── */
    function escAttr(str) {
      return String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function escHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    /* ── ENTER KEY ON MODALS ────────────────────────────────── */
    document.getElementById('newStudentName').addEventListener('keydown', e => {
      if (e.key === 'Enter') saveNewStudent();
    });

    /* ── AUTHENTICATED STARTUP ───────────────────────────────── */
    const gate=document.getElementById('crmGate'),workspace=document.getElementById('crmWorkspace'),loginForm=document.getElementById('crmLoginForm'),gateStatus=document.getElementById('crmGateStatus'),gateRetry=document.getElementById('crmGateRetry');
    function lockWorkspace(message){
      ready=false;workspace.hidden=true;workspace.inert=true;gate.hidden=false;gateStatus.textContent=message;
      loginForm.hidden=false;gateRetry.hidden=false;
    }
    async function handleAuth(result){
      if(result.state!=='ready'){
        lockWorkspace(result.state==='denied'?'This account is not authorised.':result.state==='failed'?'Sign-in failed. Check your credentials.':result.state==='unavailable'?'Connection unavailable. Retry before opening your records.':'Sign in to access your private CRM.');
        return;
      }
      if(ownerId&&ownerId!==result.userId){lockWorkspace('Account changed. Reload after preserving unsaved changes.');return;}
      gateStatus.textContent='Loading your records from Supabase…';loginForm.hidden=true;gateRetry.hidden=true;
      if(!stateSync){
        const {createCrmStore}=await import('./store.js');
        const {createStateSync}=await import('./state-sync.js');
        const store=createCrmStore(crmClient,result.userId);
        const loaded=await store.load();
        stateSync=createStateSync(store,loaded);
        state=stateSync.initial();for(const [id,d] of stateSync.initialDrafts())drafts.set(id,d);ownerId=result.userId;
        initModuleDropdown();initSectionDropdown();populateNextLessonStartTimes();detectMobile();renderStudentGrid();renderHeroScreensaver();renderNextUpCard();
        document.getElementById('topbarProfileNav').classList.remove('visible');updatePreviewCard(null,'');
      }
      ready=true;gate.hidden=true;workspace.hidden=false;workspace.inert=false;
      if(pendingWrites()){if(!saveBlocked)drainSaves();else setSyncState('failed','Unsaved changes · retry');}
      else idleStatus();
    }
    async function authAction(action){
      if(gateBusy)return;
      gateBusy=true;document.getElementById('crmLoginButton').disabled=true;gateRetry.disabled=true;
      try{await handleAuth(await action());}
      catch{lockWorkspace('Unable to load your cloud records. Nothing has been overwritten. Retry connection.');}
      finally{gateBusy=false;document.getElementById('crmLoginButton').disabled=false;gateRetry.disabled=false;}
    }
    async function boot(){
      if(!crmAuth){
        const {initialiseCrmAuth}=await import('./auth.js');
        ({auth:crmAuth,client:crmClient}=initialiseCrmAuth(window.supabase));
        crmClient.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')lockWorkspace('Session ended. Sign in again; unsaved changes remain in this tab.');});
      }
      return crmAuth.verifyOwner();
    }
    loginForm.addEventListener('submit',event=>{
      event.preventDefault();if(gateBusy||!crmAuth)return;
      const input=document.getElementById('crmPassword'),password=input.value;input.value='';
      authAction(()=>crmAuth.signIn(document.getElementById('crmEmail').value,password));
    });
    gateRetry.addEventListener('click',()=>authAction(boot));
    async function signOutCrm(){
      if(unsaved()){showToast('Save or preserve your unsaved changes before signing out.','warning');return;}
      try{await crmAuth.signOut();location.reload();}catch{showToast('Sign-out could not be confirmed.','error');}
    }
    window.addEventListener('resize',()=>{if(ready)detectMobile();},{passive:true});
    document.addEventListener('DOMContentLoaded',()=>authAction(boot));
  
// Explicit event-action allowlist; no evaluation of markup as code.
const crmActions=Object.freeze({
  "click:retrySave":(event,el)=>{retrySave();},
  "click:exportJSON":(event,el)=>{exportJSON();},
  "click:showLanding":(event,el)=>{showLanding();},
  "input:filterProfileSearch":(event,el)=>{filterProfileSearch(el.value);},
  "blur:closeProfileSearch":(event,el)=>{closeProfileSearch();},
  "click:openSettings":(event,el)=>{openSettings();},
  "input:onLandingSearch":(event,el)=>{onLandingSearch(el.value);},
  "keydown:onLandingSearchKey":(event,el)=>{onLandingSearchKey(event);},
  "click:openAddStudent":(event,el)=>{openAddStudent();},
  "input:debounceSave":(event,el)=>{debounceSave();},
  "blur:save":(event,el)=>{save();},
  "click:openNextLesson":(event,el)=>{openNextLesson();},
  "input:filterModulePicker":(event,el)=>{filterModulePicker(el.value);},
  "focus:filterModulePicker":(event,el)=>{filterModulePicker(el.value);},
  "blur:closeModulePickerDelayed":(event,el)=>{closeModulePickerDelayed();},
  "keydown:onModulePickerKey":(event,el)=>{onModulePickerKey(event);},
  "change:save":(event,el)=>{save();},
  "click:openPreply":(event,el)=>{openPreply();},
  "click:openCurrentModule":(event,el)=>{openCurrentModule();},
  "click:confirmDeleteStudent":(event,el)=>{confirmDeleteStudent();},
  "click:startEditPinned":(event,el)=>{startEditPinned();},
  "click:savePinnedNote":(event,el)=>{savePinnedNote();},
  "click:cancelEditPinned":(event,el)=>{cancelEditPinned();},
  "click:startEditCoachingProfile":(event,el)=>{startEditCoachingProfile();},
  "click:saveCoachingProfile":(event,el)=>{saveCoachingProfile();},
  "click:cancelEditCoachingProfile":(event,el)=>{cancelEditCoachingProfile();},
  "click:insertTemplate":(event,el)=>{insertTemplate();},
  "click:expandNoteEditor":(event,el)=>{expandNoteEditor();},
  "input:noteDraftChanged":(event,el)=>{noteDraftChanged();},
  "focus:noteEditorFocused":(event,el)=>{noteEditorFocused();},
  "click:cancelNoteEditor":(event,el)=>{cancelNoteEditor();},
  "click:saveNote":(event,el)=>{saveNote();},
  "click:closeAddStudentBackdrop":(event,el)=>{if(event.target===el)closeAddStudent();},
  "click:closeAddStudent":(event,el)=>{closeAddStudent();},
  "click:saveNewStudent":(event,el)=>{saveNewStudent();},
  "click:closeNextLessonBackdrop":(event,el)=>{if(event.target===el)closeNextLesson();},
  "click:closeNextLesson":(event,el)=>{closeNextLesson();},
  "click:clearNextLesson":(event,el)=>{clearNextLesson();},
  "click:saveNextLesson":(event,el)=>{saveNextLesson();},
  "click:closeSettingsBackdrop":(event,el)=>{if(event.target===el)closeSettings();},
  "click:closeSettings":(event,el)=>{closeSettings();},
  "click:signOutCrm":(event,el)=>{signOutCrm();},
  "click:saveHeroImageSettings":(event,el)=>{saveHeroImageSettings();},
  "click:clearHeroImageSettings":(event,el)=>{clearHeroImageSettings();},
  "click:openRecovery":(event,el)=>{openRecovery();},
  "click:closeConfirmBackdrop":(event,el)=>{if(event.target===el)closeConfirm();},
  "click:closeConfirm":(event,el)=>{closeConfirm();},
  "click:closeNoteEditBackdrop":(event,el)=>{if(event.target===el)closeNoteEdit();},
  "click:closeNoteEdit":(event,el)=>{closeNoteEdit();},
  "click:saveNoteEdit":(event,el)=>{saveNoteEdit();},
  "mousedown:selectModuleFromPicker":(event,el)=>{selectModuleFromPicker(el.dataset.crmArg);},
  "click:showProfileStop":(event,el)=>{event.stopPropagation();showProfile(el.dataset.crmArg);},
  "click:openModuleStop":(event,el)=>{event.stopPropagation();if(MODULES.some(m=>m.url===el.dataset.crmArg))window.open(el.dataset.crmArg,'_blank','noopener,noreferrer');},
  "click:openPreplyStop":(event,el)=>{event.stopPropagation();openPreply();},
  "click:showProfile":(event,el)=>{showProfile(el.dataset.crmArg);},
  "mousedown:switchToStudent":(event,el)=>{switchToStudent(el.dataset.crmArg);},
  "click:openNoteEdit":(event,el)=>{openNoteEdit(el.dataset.crmArg);},
  "click:archiveNote":(event,el)=>{archiveNote(el.dataset.crmArg);},
  "click:restoreNote":(event,el)=>{restoreNote(el.dataset.crmArg);},
  "click:deleteNote":(event,el)=>{deleteNote(el.dataset.crmArg);},
});
for(const type of ["click","input","blur","keydown","focus","change","mousedown"]){
  document.addEventListener(type,event=>{
    const target=event.target;if(!(target instanceof Element))return;
    const el=type==="focus"||type==="blur"?target:target.closest("[data-crm-"+type+"]");
    if(!el)return;
    const action=el.getAttribute("data-crm-"+type);
    const key=type+":"+action;
    if(Object.hasOwn(crmActions,key))crmActions[key](event,el);
  },true);
}
