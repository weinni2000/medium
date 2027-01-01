#Requires AutoHotkey v2.0
#SingleInstance Force
Persistent
InstallKeybdHook

; Talk to Claude Code in VS Code:
;   - sends the message when you say (or type) the send phrase
;   - microphone button: starts Windows dictation (Win+H)
;   - speaker button: left click = speech on/off, right click = menu
; The speech files are made by speak_answer.py, a Claude Code Stop hook in WSL.

; ---------------------------------------------------------------- settings

; Dictation rarely gets "Claude" right, so similar words count too.
SendPhrase := "i)\b(thanks|thank you|danke|tante)[\s,.]*(claude|claudia|claud|cloud|clod|klaud|klaus)\b|\b(claude|claud|cloud)[\s,.]*(thanks|thank you|danke|go)[\s.!]*$"
QuietTime := 700        ; ms the text must be unchanged before it is sent
RestartDictation := true    ; listen again after a dictated message was sent
RestartDelay := 1000    ; ms until the old recording has ended
ButtonSize := 34

VoiceDir := EnvGet("LOCALAPPDATA") "\ClaudeTalk"
VoiceOn := VoiceDir "\on"
VoiceIni := VoiceDir "\voice.ini"
; Uses your default WSL distribution; add "-d NAME" for another one
SampleCommand := 'wsl.exe -e sh -c "exec python3 ~/.claude/hooks/speak_answer.py --sample {}"'

; Keep these in step with DEFAULTS in speak_answer.py
VoiceDefaults := Map("engine", "edge", "speed", "8"
    , "edge_en", "en-US-AvaMultilingualNeural", "edge_de", "de-AT-IngridNeural"
    , "piper_en", "en_US-lessac-high", "piper_de", "de_DE-thorsten-high")

; Menu entries: label, value. Piper voices must be downloaded first (see README).
VoiceChoices := Map(
    "engine", ["edge-tts (Microsoft, online)", "edge", "Piper (on this PC only)", "piper"],
    "speed", ["Slow", "-15", "Normal", "0", "A bit faster", "8", "Fast", "25", "Very fast", "45"],
    "edge_en", ["Ava (US, female)", "en-US-AvaMultilingualNeural", "Emma (US, female)", "en-US-EmmaMultilingualNeural"
        , "Andrew (US, male)", "en-US-AndrewMultilingualNeural", "Brian (US, male)", "en-US-BrianMultilingualNeural"
        , "Hollie (UK, female)", "en-GB-HollieNeural", "Oliver (UK, male)", "en-GB-OliverNeural"],
    "edge_de", ["Ingrid (Austria, female)", "de-AT-IngridNeural", "Jonas (Austria, male)", "de-AT-JonasNeural"
        , "Tanja (Germany, female)", "de-DE-TanjaNeural", "Christoph (Germany, male)", "de-DE-ChristophNeural"
        , "Leni (Switzerland, female)", "de-CH-LeniNeural", "Jan (Switzerland, male)", "de-CH-JanNeural"],
    "piper_en", ["Lessac (US, female)", "en_US-lessac-high", "Ryan (US, male)", "en_US-ryan-high"
        , "Alan (UK, male)", "en_GB-alan-medium"],
    "piper_de", ["Thorsten (male)", "de_DE-thorsten-high", "Kerstin (female)", "de_DE-kerstin-medium"])

; ------------------------------------------------------------------- setup

; Real screen coordinates, also with several scaled monitors
DllCall("SetThreadDpiAwarenessContext", "ptr", -4, "ptr")

Uia := ComObject("{ff48dba4-60ef-4201-aa87-54103eef594e}", "{30cbe57d-d9d0-452a-ab13-7ac5ac4825ee}")
LastText := "", ChangedAt := 0, Armed := false, Attempts := 0
EnterAt := 0, Dictated := false, BuiltInMic := false
ButtonPos := ""
InputEl := 0   ; the Claude input field that had the focus last

MicButton := NewButton(&MicText)
MicButton.BackColor := "C6613F"
MicText.Value := Chr(0xE720)
MicText.OnEvent("Click", MicClick)

SpeakerButton := NewButton(&SpeakerText)
SpeakerText.OnEvent("Click", ToggleVoice)
SpeakerText.OnEvent("DoubleClick", ToggleVoice)
SpeakerText.OnEvent("ContextMenu", (*) => ShowVoiceMenu())

DirCreate VoiceDir
try FileDelete VoiceDir "\speech-*"     ; don't play old speech at startup
DrawSpeaker()
SetTimer PlayNewSpeech, 300
SetTimer CheckInput, 250

; Win+H pressed by hand: Windows dictation is in use from now on
~#h::global BuiltInMic := false

; ----------------------------------------------------------------- buttons

; A window that never takes the focus, so the cursor stays in the input field
NewButton(&label) {
    button := Gui("+AlwaysOnTop -Caption +ToolWindow +E0x08000000 -DPIScale")
    button.MarginX := 0, button.MarginY := 0
    button.SetFont("s12 cWhite", "Segoe MDL2 Assets")
    label := button.AddText("x0 y0 w" ButtonSize " h" ButtonSize " Center +0x200")
    return button
}

MicClick(*) {
    global BuiltInMic := false
    Send "#h"
}

PlaceButtons(visible) {
    global ButtonPos
    pos := ""
    if visible && InputPosition(&x, &y, &w)
        pos := (x + w - ButtonSize) "," (y - ButtonSize - 14)
    if (pos = ButtonPos)
        return
    ButtonPos := pos
    if (pos = "") {
        MicButton.Hide()
        SpeakerButton.Hide()
        return
    }
    size := " w" ButtonSize " h" ButtonSize, top := " y" (y - ButtonSize - 14)
    MicButton.Show("NA x" (x + w - ButtonSize) top size)
    SpeakerButton.Show("NA x" (x + w - 2 * ButtonSize - 8) top size)
}

; ------------------------------------------------------------ send by voice

CheckInput() {
    global LastText, ChangedAt, Armed, Attempts, EnterAt, Dictated, BuiltInMic
    ok := WinActive("ahk_exe Code.exe") && ReadInput(&text)
    PlaceButtons(ok)
    if !ok
        return
    if RegExMatch(text, "^(Listening|Starting)…$")   ; the extension's own mic records
        BuiltInMic := true
    if (text !== LastText) {
        LastText := text, ChangedAt := A_TickCount
        if !RegExMatch(text, SendPhrase) {
            ; Phrase gone shortly after our Enter = message was sent
            if (EnterAt && A_TickCount - EnterAt < 3000 && Dictated && RestartDictation)
                SetTimer ListenAgain, -RestartDelay
            Armed := true, Attempts := 0, EnterAt := 0
        }
        return
    }
    if !Armed || !RegExMatch(text, SendPhrase) || A_TickCount - ChangedAt < QuietTime
        return
    if (Attempts = 0)   ; last change came without a key press = dictated
        Dictated := A_TimeIdleKeyboard - (A_TickCount - ChangedAt) > 600
    try ComCall(3, InputEl)   ; SetFocus, in case the mic button has the focus
    Send "{Enter}"
    EnterAt := A_TickCount, ChangedAt := A_TickCount
    if (++Attempts >= 3)   ; don't press Enter forever
        Armed := false
}

; Both shortcuts are toggles, so press only once per sent message
ListenAgain() {
    if !WinActive("ahk_exe Code.exe") || !ReadInput(&text) || A_TimeIdleKeyboard <= RestartDelay
        return
    if !BuiltInMic
        Send "#h"
    else if !RegExMatch(text, "^(Listening|Starting)…$")
        Send "^d"
}

; ------------------------------------------------------------------ speech

ToggleVoice(*) {
    if FileExist(VoiceOn) {
        FileDelete VoiceOn
        StopSpeech()
    } else
        FileAppend "", VoiceOn
    DrawSpeaker()
}

DrawSpeaker() {
    on := FileExist(VoiceOn)
    SpeakerButton.BackColor := on ? "C6613F" : "6B6B6B"
    SpeakerText.Value := Chr(on ? 0xE767 : 0xE74F)
    SpeakerText.Redraw()
}

StopSpeech() {
    try SoundPlay "does-not-exist.wav"   ; ends the current playback
    try FileDelete VoiceDir "\speech-*"
}

; Play what the hook wrote; newer speech replaces the current one
PlayNewSpeech() {
    static played := ""
    newest := ""
    Loop Files VoiceDir "\speech-*"
        if StrCompare(A_LoopFileName, newest) > 0
            newest := A_LoopFileName
    if (newest = "" || newest = played)
        return
    played := newest
    if !FileExist(VoiceOn) && !InStr(newest, "sample")   ; samples always play
        return
    try SoundPlay VoiceDir "\" newest
    Loop Files VoiceDir "\speech-*"
        if (A_LoopFileName != newest)
            try FileDelete A_LoopFileFullPath
}

VoiceSetting(name) => IniRead(VoiceIni, "voice", name, VoiceDefaults[name])

ShowVoiceMenu() {
    window := WinExist("A")
    engine := VoiceSetting("engine")
    m := Menu()
    m.Add("Stop speaking", (*) => StopSpeech())
    m.Add()
    AddChoices(m, "engine", "en")
    m.Add()
    for language, title in Map("de", "German voice", "en", "English voice") {
        voices := Menu()
        AddChoices(voices, engine "_" language, language)
        m.Add(title, voices)
    }
    speed := Menu()
    AddChoices(speed, "speed", "en")
    m.Add("Speed", speed)
    m.Add()
    m.Add("Play English sample", (*) => PlaySample("en"))
    m.Add("Play German sample", (*) => PlaySample("de"))
    m.Show()
    if window   ; cursor back into the input field
        try WinActivate window
}

AddChoices(m, name, language) {
    choices := VoiceChoices[name], current := VoiceSetting(name)
    Loop choices.Length // 2 {
        label := choices[2 * A_Index - 1], value := choices[2 * A_Index]
        m.Add(label, Choose.Bind(name, value, language), "Radio")
        if (value = current)
            m.Check(label)
    }
}

; Save the choice and let the user hear it
Choose(name, value, language, *) {
    IniWrite value, VoiceIni, "voice", name
    PlaySample(language)
}

PlaySample(language) {
    try Run StrReplace(SampleCommand, "{}", language),, "Hide"
}

; ----------------------------------------------- input field (UI Automation)

InputPosition(&x, &y, &w) {
    try {
        r := Buffer(16, 0)
        ComCall(43, InputEl, "ptr", r)            ; CurrentBoundingRectangle
        x := NumGet(r, 0, "int"), y := NumGet(r, 4, "int"), w := NumGet(r, 8, "int") - x
        return w > 0
    } catch {
        return false
    }
}

; Reads Claude's input field. It must have the focus, or the extension's own
; microphone button while it records.
ReadInput(&text) {
    global InputEl
    el := 0
    try {
        ComCall(8, Uia, "ptr*", &el)           ; GetFocusedElement
        if !el
            return false
        name := UiaProperty(el, 30005)
        if (name = "Message input") {
            if InputEl
                ObjRelease(InputEl)
            InputEl := el, el := 0
        } else if !InputEl || !RegExMatch(name, "^(Stop recording|Voice dictation)$")
            return false
        text := UiaProperty(InputEl, 30045)          ; Value
        return true
    } catch {
        return false
    } finally {
        if el
            ObjRelease(el)
    }
}

UiaProperty(el, id) {
    v := Buffer(24, 0)
    ComCall(10, el, "int", id, "ptr", v)        ; GetCurrentPropertyValue
    s := (NumGet(v, 0, "ushort") = 8 && NumGet(v, 8, "ptr")) ? StrGet(NumGet(v, 8, "ptr"), "UTF-16") : ""
    DllCall("oleaut32\VariantClear", "ptr", v)
    return s
}
