package com.ekosight.taskflow.phone;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.Test;

/** A shared chat file: a .txt as it is; from a .zip only the first .txt; limits say why. */
public class ChatTextTest {
    private static final String CHAT = "14/11/2026, 10:00 am - Asha Sample: Namaste\n14/11/2026, 10:01 am - Ravi Sample: Hello\n";

    private static byte[] zip(Object... nameThenBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(out)) {
            for (int i = 0; i < nameThenBytes.length; i += 2) {
                z.putNextEntry(new ZipEntry((String) nameThenBytes[i]));
                z.write((byte[]) nameThenBytes[i + 1]);
                z.closeEntry();
            }
        }
        return out.toByteArray();
    }

    private static ChatText.Result read(byte[] bytes, String name, String type) throws IOException {
        return ChatText.read(new ByteArrayInputStream(bytes), name, type);
    }

    @Test
    public void aTextFileIsTakenAsItIs() throws IOException {
        ChatText.Result r = read(CHAT.getBytes(StandardCharsets.UTF_8), "WhatsApp Chat with Asha Sample.txt", "text/plain");
        assertNull(r.problem);
        assertEquals(CHAT, new String(r.text, StandardCharsets.UTF_8));
    }

    @Test
    public void fromAZipOnlyTheFirstChatTextIsRead() throws IOException {
        byte[] photo = new byte[300_000];
        Arrays.fill(photo, (byte) 7);
        byte[] z = zip("IMG-20261114-WA0001.jpg", photo, "__MACOSX/._chat.txt", "junk".getBytes(StandardCharsets.UTF_8),
            "WhatsApp Chat with Asha Sample.txt", CHAT.getBytes(StandardCharsets.UTF_8), "notes.txt", "other".getBytes(StandardCharsets.UTF_8));
        ChatText.Result r = read(z, "WhatsApp Chat with Asha Sample.zip", "application/zip");
        assertNull(r.problem);
        assertArrayEquals(CHAT.getBytes(StandardCharsets.UTF_8), r.text);
        // known by its first bytes even when the name and type say nothing
        assertNull(read(z, "shared", null).problem);
    }

    @Test
    public void problemsAreNamed() throws IOException {
        assertEquals("NO_TEXT", read(zip("IMG-1.jpg", new byte[] {1, 2, 3}), "a.zip", "application/zip").problem);
        assertEquals("NOT_ZIP", read("not a zip at all".getBytes(StandardCharsets.UTF_8), "a.zip", "application/zip").problem);
        assertEquals("EMPTY", read(new byte[0], "a.txt", "text/plain").problem);
        byte[] big = new byte[ChatText.MAX_TEXT_BYTES + 1];
        Arrays.fill(big, (byte) 'a');
        assertEquals("TOO_BIG", read(big, "a.txt", "text/plain").problem);
        assertEquals("TOO_BIG", read(zip("_chat.txt", big), "a.zip", "application/zip").problem);
        Object[] many = new Object[(ChatText.MAX_ENTRIES + 1) * 2];
        for (int i = 0; i <= ChatText.MAX_ENTRIES; i += 1) {
            many[i * 2] = "IMG-" + i + ".jpg";
            many[i * 2 + 1] = new byte[] {1};
        }
        assertEquals("TOO_MANY", read(zip(many), "a.zip", "application/zip").problem);
    }

    @Test
    public void whatCountsAsAChatFile() {
        assertTrue(ChatText.isChatFile("WhatsApp Chat with Asha Sample.txt", null));
        assertTrue(ChatText.isChatFile("WhatsApp Chat - Asha Sample.zip", null));
        assertTrue(ChatText.isChatFile("shared", "text/plain"));
        assertTrue(ChatText.isChatFile("shared", "application/x-zip-compressed"));
        assertFalse(ChatText.isChatFile("photo.jpg", "image/jpeg"));
        assertTrue(ChatText.isChatEntry("_chat.txt"));
        assertTrue(ChatText.isChatEntry("chats/WhatsApp Chat with Asha Sample.txt"));
        assertFalse(ChatText.isChatEntry("__MACOSX/._chat.txt"));
        assertFalse(ChatText.isChatEntry("folder.txt/"));
        assertFalse(ChatText.isChatEntry("IMG-1.jpg"));
    }
}
