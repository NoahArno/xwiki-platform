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

import java.util.HashSet;
import java.util.Set;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Unit tests for {@link ShortLinkCodeGenerator}.
 *
 * @version $Id$
 */
class ShortLinkCodeGeneratorTest
{
    private final ShortLinkCodeGenerator generator = new ShortLinkCodeGenerator();

    @Test
    void generateProducesValidUniqueCodes()
    {
        Set<String> codes = new HashSet<>();
        for (int i = 0; i < 1000; i++) {
            String code = this.generator.generate();
            assertEquals(ShortLinkCodeGenerator.CODE_LENGTH, code.length());
            assertTrue(ShortLinkCodeGenerator.isValid(code), code);
            // No character that can be confused when read or typed.
            assertFalse(code.contains("0"));
            assertFalse(code.contains("O"));
            assertFalse(code.contains("1"));
            assertFalse(code.contains("l"));
            assertFalse(code.contains("I"));
            codes.add(code);
        }
        // With ~1.28e14 combinations, 1000 codes should all be different.
        assertEquals(1000, codes.size());
    }

    @Test
    void isValidRejectsMalformedCodes()
    {
        assertFalse(ShortLinkCodeGenerator.isValid(null));
        assertFalse(ShortLinkCodeGenerator.isValid(""));
        assertFalse(ShortLinkCodeGenerator.isValid("AbCdEf2"));
        assertFalse(ShortLinkCodeGenerator.isValid("AbCdEf234"));
        assertFalse(ShortLinkCodeGenerator.isValid("AbCdEf20"));
        assertFalse(ShortLinkCodeGenerator.isValid("AbCdEf2O"));
        assertFalse(ShortLinkCodeGenerator.isValid("AbCdEf2/"));
        assertTrue(ShortLinkCodeGenerator.isValid("AbCdEf23"));
    }
}
