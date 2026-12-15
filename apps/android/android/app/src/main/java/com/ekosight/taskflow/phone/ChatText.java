package com.ekosight.taskflow.phone;

import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipInputStream;

/**
 * The chat text of a WhatsApp chat export shared to TaskFlow (WhatsApp chat
 * sync). A .txt is taken as it is; from a .zip (an export with media) only
 * the first .txt is read, and the photos, voice notes and documents in it are
 * skipped, never copied. No Android classes, so it is tested on the JVM.
 *
 * Limits, the same as the web app's: at most 5 MB of chat text, at most 2,000
 * entries in a zip, and at most 200 MB read from the shared file.
 */
final class ChatText {
    private ChatText() {}

    static final int MAX_TEXT_BYTES = 5 * 1024 * 1024;
    static final int MAX_ENTRIES = 2000;
    static final long MAX_READ_BYTES = 200L * 1024 * 1024;

    /** What reading gave: the text's bytes, or a problem code the page explains. */
    static final class Result {
        final byte[] text;
        final String problem;

        private Result(byte[] text, String problem) {
            this.text = text;
            this.problem = problem;
        }

        static Result ok(byte[] text) { return new Result(text, null); }
        static Result problem(String code) { return new Result(null, code); }
    }

    /** Whether a shared file looks like a chat export, by its name or its type. */
    static boolean isChatFile(String name, String type) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String t = type == null ? "" : type.toLowerCase(Locale.ROOT);
        return n.endsWith(".txt") || n.endsWith(".zip") || t.startsWith("text/plain") || t.contains("zip");
    }

    static boolean isZip(String name, String type, byte[] head) {
        if (head != null && head.length >= 4 && head[0] == 'P' && head[1] == 'K' && head[2] == 3 && head[3] == 4) return true;
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String t = type == null ? "" : type.toLowerCase(Locale.ROOT);
        return n.endsWith(".zip") || t.contains("zip");
    }

    /** The entry holding the chat: a .txt that is not a folder or a macOS leftover. */
    static boolean isChatEntry(String name) {
        if (name == null || name.endsWith("/")) return false;
        String n = name.toLowerCase(Locale.ROOT);
        if (!n.endsWith(".txt")) return false;
        return !(n.startsWith("__macosx/") || n.contains("/__macosx/") || n.startsWith("._") || n.contains("/._"));
    }

    /** Reads the chat text out of a shared file. */
    static Result read(InputStream raw, String name, String type) throws IOException {
        Counting in = new Counting(raw);
        byte[] head = new byte[4];
        in.mark(8);
        int got = in.read(head, 0, 4);
        in.reset();
        if (got <= 0) return Result.problem("EMPTY");
        if (!isZip(name, type, got == 4 ? head : null)) return limited(in);
        try (ZipInputStream zip = new ZipInputStream(in)) {
            int entries = 0;
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                entries += 1;
                if (entries > MAX_ENTRIES) return Result.problem("TOO_MANY");
                if (in.count > MAX_READ_BYTES) return Result.problem("TOO_BIG");
                if (!isChatEntry(e.getName())) continue;
                if (e.getSize() > MAX_TEXT_BYTES) return Result.problem("TOO_BIG");
                return limited(zip);
            }
            return Result.problem(entries == 0 ? "NOT_ZIP" : "NO_TEXT");
        } catch (ZipException | IllegalArgumentException ex) {
            return Result.problem("NOT_ZIP");
        } catch (TooMuch ex) {
            return Result.problem("TOO_BIG");
        }
    }

    private static Result limited(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        int n;
        try {
            while ((n = in.read(buffer)) > 0) {
                if (out.size() + n > MAX_TEXT_BYTES) return Result.problem("TOO_BIG");
                out.write(buffer, 0, n);
            }
        } catch (TooMuch ex) {
            return Result.problem("TOO_BIG");
        }
        if (out.size() == 0) return Result.problem("EMPTY");
        return Result.ok(out.toByteArray());
    }

    private static final class TooMuch extends IOException {
        TooMuch() { super("too large"); }
    }

    /** Counts what is read from the shared file, and stops past 200 MB. */
    private static final class Counting extends FilterInputStream {
        long count;
        private long marked;

        Counting(InputStream in) {
            super(in.markSupported() ? in : new java.io.BufferedInputStream(in));
        }

        private void add(long n) throws TooMuch {
            if (n > 0) count += n;
            if (count > MAX_READ_BYTES) throw new TooMuch();
        }

        @Override public int read() throws IOException {
            int b = super.read();
            if (b >= 0) add(1);
            return b;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, len);
            add(n);
            return n;
        }

        @Override public long skip(long n) throws IOException {
            long s = super.skip(n);
            add(s);
            return s;
        }

        @Override public synchronized void mark(int limit) {
            super.mark(limit);
            marked = count;
        }

        @Override public synchronized void reset() throws IOException {
            super.reset();
            count = marked;
        }
    }
}
