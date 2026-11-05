/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package org.xwiki.shortlink.internal;

import java.security.SecureRandom;

import javax.inject.Singleton;

import org.xwiki.component.annotation.Component;

/**
 * Generates random short codes.
 * <p>
 * The alphabet excludes characters that are easy to confuse when read aloud or copied: {@code 0 O 1 l I}.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = ShortLinkCodeGenerator.class)
@Singleton
public class ShortLinkCodeGenerator
{
    /**
     * The alphabet used to generate codes (58 characters).
     */
    public static final String ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

    /**
     * The length of a code.
     */
    public static final int CODE_LENGTH = 8;

    private final SecureRandom random = new SecureRandom();

    /**
     * @return a new random code
     */
    public String generate()
    {
        char[] code = new char[CODE_LENGTH];
        for (int i = 0; i < CODE_LENGTH; i++) {
            code[i] = ALPHABET.charAt(this.random.nextInt(ALPHABET.length()));
        }
        return new String(code);
    }

    /**
     * @param code the code to check
     * @return {@code true} if the code has the expected format
     */
    public static boolean isValid(String code)
    {
        if (code == null || code.length() != CODE_LENGTH) {
            return false;
        }
        for (int i = 0; i < code.length(); i++) {
            if (ALPHABET.indexOf(code.charAt(i)) < 0) {
                return false;
            }
        }
        return true;
    }
}
